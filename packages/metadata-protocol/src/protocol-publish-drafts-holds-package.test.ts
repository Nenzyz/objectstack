// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [CD1 review, finding 1] A package route's Publish acts only on the drafts the
 * route holds. An App's customization pair is shared by its member packages, so
 * `publish-drafts` on the pair would otherwise ship every member's edits.
 * `holdsPackage` narrows the batch to drafts that declare it as the package
 * they override, or declare none (the same rule the `_drafts` list is filtered
 * by on the client).
 */
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { draftHeldBy } from './draft-holder.js';

const PAIR = 'app.demo';
const installedPackage = (id: string) => (id === PAIR ? { manifest: { id } } : undefined);

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
    updated_at?: string;
    created_at?: string;
}

interface HistoryRow {
    id: string;
    event_seq: number;
    name: string;
    type: string;
    version: number;
    operation_type: string;
    metadata: string | null;
    checksum: string | null;
    previous_checksum: string | null;
    change_note?: string | null;
    source?: string | null;
    organization_id: string | null;
    recorded_by?: string | null;
    recorded_at: string;
}

// Overlay rows are keyed by (type, name, org, state, package_id) — the ADR-0048
// key — so two packages' drafts for the SAME (type, name) coexist as distinct
// rows. That coexistence is the whole precondition of this defect.
function keyOf(w: Record<string, unknown>) {
    return `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
}

/** Does row `r` satisfy `where` (top-level eq + `$or` + `organization_id IS NULL`)? */
function matchesMetadataWhere(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (k === '$or') {
            const clauses = v as Array<Record<string, unknown>>;
            if (!clauses.some((c) => matchesMetadataWhere(r, c))) return false;
            continue;
        }
        // `undefined` = "dimension not constrained"; `null` = "must be NULL".
        if (v === undefined) continue;
        if ((r as any)[k] !== v) return false;
    }
    return true;
}

function makeStubEngine() {
    const rows = new Map<string, Row>();
    const historyRows: HistoryRow[] = [];
    let nextId = 0;

    const findRow = (w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of rows) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        // Exact-key lookup when the caller SCOPED the read by package. When
        // `package_id` is absent (the pre-fix promote's "match any package"
        // lookup) fall back to an insertion-ordered scan returning the FIRST
        // match — the deterministic stand-in for a real driver's undefined
        // `findOne` order, and what makes the wrong row win below.
        if (w.package_id !== undefined) {
            const k = keyOf(w);
            const r = rows.get(k);
            return r ? { key: k, row: r } : null;
        }
        for (const [k, r] of rows) if (matchesMetadataWhere(r, w)) return { key: k, row: r };
        return null;
    };

    const matchesHistory = (h: HistoryRow, w: Record<string, unknown>): boolean => {
        if (w.organization_id !== undefined && h.organization_id !== w.organization_id) return false;
        if (w.type !== undefined && h.type !== w.type) return false;
        if (w.name !== undefined && h.name !== w.name) return false;
        if (w.version !== undefined && h.version !== w.version) return false;
        if (w.operation_type !== undefined && h.operation_type !== w.operation_type) return false;
        return true;
    };

    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            if (table === 'sys_metadata_history') {
                return historyRows.find((h) => matchesHistory(h, opts.where)) ?? null;
            }
            return findRow(opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where: Record<string, unknown> }) {
            if (table === 'sys_metadata_history') {
                return historyRows.filter((h) => matchesHistory(h, opts.where));
            }
            return Array.from(rows.values()).filter((r) => matchesMetadataWhere(r, opts.where));
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table === 'sys_metadata_audit') return { id: 'audit_skip' };
            if (table === 'sys_metadata_history') {
                nextId += 1;
                const h: HistoryRow = { id: `h_${nextId}`, ...(data as any) };
                historyRows.push(h);
                return { id: h.id };
            }
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(_t: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as any) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(opts.where);
            if (!found) return { deleted: 0 };
            rows.delete(found.key);
            return { deleted: 1 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            // No declared package namespace → publishPackageDrafts skips the
            // ADR-0028 prefix check (legacy-grandfathered path).
            getPackage: installedPackage,
        },
    };
    return { engine, rows, historyRows };
}


// A page, not an object: the 19 object schema is closed over `overrides`,
// while a page body carries it (the shape the member-draft read-back pins).
const body = (name: string, label: string, overridesPackage?: string) => ({
    name,
    label,
    type: 'record',
    object: 'tcrm_contract',
    ...(overridesPackage ? { overrides: { package: overridesPackage } } : {}),
});

function seed(rows: Map<string, Row>, name: string, overridesPackage?: string) {
    const row: Row = {
        id: `seed_${name}`, type: 'page', name, organization_id: null, package_id: PAIR, state: 'draft', version: 1,
        metadata: JSON.stringify(body(name, name, overridesPackage)), checksum: `sha-${name}`,
    };
    rows.set(keyOf(row as any), row);
}
const pending = (rows: Map<string, Row>) =>
    Array.from(rows.values()).filter((r) => r.state === 'draft').map((r) => r.name).sort();

describe('draftHeldBy', () => {
    it('holds a draft that declares the package, or declares none; not another package\'s', () => {
        expect(draftHeldBy({}, 'app.a')).toBe(true);
        expect(draftHeldBy({ overridesPackage: 'app.a' }, 'app.a')).toBe(true);
        expect(draftHeldBy({ overridesPackage: 'app.b' }, 'app.a')).toBe(false);
    });
    it('no holder named: every draft is held (the App-level view)', () => {
        expect(draftHeldBy({ overridesPackage: 'app.b' }, undefined)).toBe(true);
        expect(draftHeldBy({ overridesPackage: 'app.b' }, null)).toBe(true);
    });
});

describe('publishPackageDrafts({ holdsPackage })', () => {
    it('publishes only the drafts the route holds and leaves the others pending', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        seed(rows, 'mine_a', 'app.a');
        seed(rows, 'theirs_b', 'app.b');
        seed(rows, 'undeclared');

        const res: any = await protocol.publishPackageDrafts({ packageId: PAIR, holdsPackage: 'app.a' } as any);

        expect(res.failed).toEqual([]);
        expect(res.publishedCount).toBe(2);
        expect(pending(rows)).toEqual(['theirs_b']);
    });

    it('without holdsPackage the whole pair is published (the App-level view)', async () => {
        const { engine, rows } = makeStubEngine();
        const protocol = new ObjectStackProtocolImplementation(engine);
        seed(rows, 'mine_a', 'app.a');
        seed(rows, 'theirs_b', 'app.b');

        const res: any = await protocol.publishPackageDrafts({ packageId: PAIR } as any);

        expect(res.publishedCount).toBe(2);
        expect(pending(rows)).toEqual([]);
    });
});
