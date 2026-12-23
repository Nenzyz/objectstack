// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [CD1 re-review R1, R2] `POST /packages/:id/publish-drafts` takes `holdsPackage`
 * (publish only the drafts a package route holds). A malformed value is refused
 * `400` before anything is published, as `message` is; it never falls back to
 * publishing the whole package. A valid one reaches the protocol.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import '../lint-root-preload.testkit.js';
// Paid at collection, not inside a clocked case: the dispatcher's package domain
// reaches it through a dynamic import (check:test-source-alias).
import '@objectstack/metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
    SysMetadataObject,
    SysMetadataHistoryObject,
    SysMetadataAuditObject,
    SysMetadataCommitObject,
} from '@objectstack/metadata-core';
import { captureExpectedReadRefusals, type ExpectedReadRefusalCapture } from '../expected-read-refusal-noise.js';
import { HttpDispatcher } from '../http-dispatcher.js';

const PKG = 'com.notes.app';
const PLATFORM_PKG = '@objectstack/platform-objects';
/** The object the published views bind to; the build probe reads it (see the list-commits suite). */
const UNBOUND_PROBE_OBJECT = 'anything';

let cleanup: Array<() => void> = [];
let noise: ExpectedReadRefusalCapture | null = null;
afterEach(() => {
    for (const c of cleanup) c();
    cleanup = [];
    expect(noise?.tablesSeen() ?? ['no capture was installed']).toEqual([]);
    noise = null;
});

/**
 * [#32455] `channel` and `namespace` are for the visibility-flip pins below:
 * the publish-time authoring gate runs on the `environment` channel only, and
 * the pre-flight namespace rule needs a declared namespace. Defaults are this
 * file's original boot.
 */
async function boot(opts: { channel?: 'environment' | 'package-author'; namespace?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'os-publish-note-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({
        client: 'better-sqlite3',
        connection: { filename: join(dir, 'data.sqlite') },
        useNullAsDefault: true,
    });
    const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[];
    noise = captureExpectedReadRefusals([UNBOUND_PROBE_OBJECT]);
    noise.captureDriver(driver);
    await driver.initObjects(objects);

    const engine = new ObjectQL();
    noise.captureEngine(engine);
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of objects) engine.registry.registerObject(o, PLATFORM_PKG);
    engine.registry.installPackage(
        { id: PKG, name: PKG, version: '1.0.0', ...(opts.namespace ? { namespace: opts.namespace } : {}) } as any,
        'authored',
    );
    cleanup.push(() => { void engine.destroy(); });

    const protocol = new ObjectStackProtocolImplementation(engine as any, undefined, undefined, opts.channel ?? 'package-author');
    const kernel: any = {
        getService: (name: string) => {
            if (name === 'protocol') return Promise.resolve(protocol);
            if (name === 'objectql') return Promise.resolve(engine);
            return null;
        },
        // [#32455] A spy, so a pin can say whether `metadata:reloaded` was announced.
        context: { getService: () => null, trigger: vi.fn() },
    };
    return { engine, protocol, dispatcher: new HttpDispatcher(kernel), trigger: kernel.context.trigger as ReturnType<typeof vi.fn> };
}

async function draftViews(protocol: any, names: string[]) {
    for (const name of names) {
        await protocol.saveMetaItem({
            type: 'view',
            name,
            item: {
                name,
                label: name,
                type: 'grid',
                object: UNBOUND_PROBE_OBJECT,
                viewKind: 'list',
                data: { provider: 'object', object: UNBOUND_PROBE_OBJECT },
                columns: ['id'],
            },
            packageId: PKG,
            mode: 'draft',
        });
    }
}

const caller = (userId: string) => ({
    request: {},
    executionContext: { userId, systemPermissions: ['manage_metadata', 'studio.access'] },
}) as any;


describe('publish-drafts holdsPackage', () => {
    it.each([[123], [''], [['app.a']], [{ package: 'app.a' }]])('a malformed holdsPackage (%j) is refused 400 and nothing is published', async (bad) => {
        const env = await boot();
        await draftViews(env.protocol, ['hp_view']);
        const spy = vi.spyOn(env.protocol, 'publishPackageDrafts');

        const result = await env.dispatcher.handlePackages(`/${PKG}/publish-drafts`, 'POST', { holdsPackage: bad }, {}, caller('u_alice'));

        expect(result.response?.status).toBe(400);
        expect(spy).not.toHaveBeenCalled();
        const drafts = (await env.engine.find('sys_metadata', { where: { state: 'draft', package_id: PKG } })) as any[];
        expect(drafts.length).toBeGreaterThan(0);
    });

    it('a valid holdsPackage reaches the protocol, and an absent one sends none', async () => {
        const env = await boot();
        await draftViews(env.protocol, ['hp_view']);
        const spy = vi.spyOn(env.protocol, 'publishPackageDrafts');

        const held = await env.dispatcher.handlePackages(`/${PKG}/publish-drafts`, 'POST', { holdsPackage: 'app.team.orders' }, {}, caller('u_alice'));
        expect(held.response?.status).toBe(200);
        expect(spy.mock.calls[0]![0]).toMatchObject({ packageId: PKG, holdsPackage: 'app.team.orders' });

        await draftViews(env.protocol, ['hp_view2']);
        await env.dispatcher.handlePackages(`/${PKG}/publish-drafts`, 'POST', {}, {}, caller('u_alice'));
        expect('holdsPackage' in (spy.mock.calls[1]![0] as object)).toBe(false);
    });

    it('a body that is not a JSON object is refused 400 by the whole-body sentence, which names holdsPackage [#28541]', async () => {
        const env = await boot();
        await draftViews(env.protocol, ['hp_view']);
        const spy = vi.spyOn(env.protocol, 'publishPackageDrafts');

        for (const body of [[], 'x', 42]) {
            const result = await env.dispatcher.handlePackages(`/${PKG}/publish-drafts`, 'POST', body, {}, caller('u_alice'));
            const response: any = result.response;
            expect(response?.status, JSON.stringify(body)).toBe(400);
            expect(response?.body?.error?.message, JSON.stringify(body)).toContain('"holdsPackage"?: string');
        }
        expect(spy).not.toHaveBeenCalled();
    });
});
