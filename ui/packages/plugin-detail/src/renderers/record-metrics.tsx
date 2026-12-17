/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `record:metrics` — ADR-0168 D5. A row of 1-6 figure tiles about THIS record.
 *
 * A tile's value is one of three arms (the spec's `RecordMetricsProps`):
 *   - `{ field }`            a field, or a one-hop reference path, of the record;
 *   - `{ aggregate, … }`     an aggregate over rows tied to the record, tied the
 *                            way `record:related_list` ties them
 *                            (`relationshipField` on `object` stores the page
 *                            record's `relationshipValueField`, default `id`);
 *   - `{ daysSince }`        whole days from a date (a field, or a min/max
 *                            aggregate) to today in the reader's time zone.
 *
 * Read path (ADR-0168 D5): ONE aggregate read per aggregate tile, all started
 * together, through the data door's aggregate (`readAggregate`, the read
 * `element:number` also uses), so organization, row-level and field security
 * scope it like any list read. A tile whose object or field the reader may not
 * read — or whose read the server refuses — draws the refusal state, never `0`;
 * any other failed read draws the error state, never `0`.
 */

import * as React from 'react';
import { readAggregate, LazyIcon, cn, EmptyValue } from '@object-ui/components';
import { toFilterNodeSafely, toPredicateRecord, getDisplayTimeZone } from '@object-ui/core';
import { useAdapter, useDataInvalidation, useFilterScope, useRecordContext, useResolvedFilter } from '@object-ui/react';
import { formatDisplayNumber, pickLocalized, useDisplayLocale, useLocalization } from '@object-ui/i18n';
import { formatDate } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import { NoAccessMark } from '../NoAccessMark';
import { useDetailTranslation } from '../useDetailTranslation';
import { parseReferencePath, readReferencePath } from '../referencePath';
import { isRefusedFeedRead } from './recordActivityFeed';

type TileFormat = 'number' | 'currency' | 'percent' | 'date' | 'days';
type TileColor = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

interface AggregateValue {
  aggregate: 'count' | 'sum' | 'avg' | 'min' | 'max';
  object: string;
  field?: string;
  relationshipField: string;
  relationshipValueField?: string;
  filter?: unknown[];
}

interface MetricTile {
  label?: unknown;
  value?: { field?: string; daysSince?: { field?: string } & Partial<AggregateValue> } & Partial<AggregateValue>;
  format?: TileFormat;
  color?: TileColor;
  icon?: string;
  description?: unknown;
}

export interface RecordMetricsRendererProps {
  schema?: { tiles?: MetricTile[] } & Record<string, any>;
  className?: string;
  [k: string]: any;
}

type TileResult =
  | { state: 'loading' }
  | { state: 'ok'; value: unknown; fieldType?: string; currency?: string }
  | { state: 'empty' }
  | { state: 'refused' }
  | { state: 'error' };

const LOADING: TileResult = { state: 'loading' };

/** The accent each colour token draws; the value text carries the meaning, never the colour. */
const COLOR_CLASS: Record<TileColor, string> = {
  neutral: 'border-border',
  info: 'border-l-4 border-l-sky-500',
  success: 'border-l-4 border-l-emerald-500',
  warning: 'border-l-4 border-l-amber-500',
  danger: 'border-l-4 border-l-red-500',
};

/** A calendar day (`YYYY-MM-DD`) of an instant in the reader's display zone; a bare date is its own day. */
function dayNumber(value: unknown, zone: string | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86_400_000;
  }
  const date = value instanceof Date ? value : new Date(value as string | number);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date);
  const pick = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(pick('year'), pick('month') - 1, pick('day')) / 86_400_000;
}

/** Whole days from `value` to `now`, in `zone`; `null` for a missing or unreadable date. */
export function wholeDaysSince(value: unknown, now: Date, zone: string | undefined): number | null {
  const from = dayNumber(value, zone);
  const to = dayNumber(now, zone);
  if (from === null || to === null) return null;
  return Math.round(to - from);
}

function useTileResults(tiles: MetricTile[], enabled: boolean): TileResult[] {
  const ctx = useRecordContext();
  const ctxAdapter = ctx?.dataSource as any;
  const hookAdapter = useAdapter() as any;
  const adapter = ctxAdapter ?? hookAdapter;
  const perms = usePermissions();
  const scope = useFilterScope();
  const objectName = ctx?.objectName ?? '';
  const objectFields = (ctx?.objectSchema as any)?.fields;
  const record = ctx?.data as Record<string, unknown> | null | undefined;
  const recordId = ctx?.recordId;
  const zone = getDisplayTimeZone();

  // The authored aggregate filters, with context tokens resolved ONCE through the
  // shared resolver (the same one `element:number` and the related list use).
  const authoredFilters = useResolvedFilter(
    tiles.map((t) => aggregateOf(t)?.filter ?? null),
    scope,
  ) as unknown as Array<unknown[] | null>;
  const key = JSON.stringify([tiles, authoredFilters, recordId, record]);
  const invalidation = useDataInvalidation(undefined);

  const [results, setResults] = React.useState<TileResult[]>(() => tiles.map(() => LOADING));

  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setResults(tiles.map(() => LOADING));
    const stored = (name: string): unknown => {
      if (name === 'id') return recordId ?? null;
      const flat = toPredicateRecord(record ?? undefined, objectFields) as Record<string, unknown> | undefined;
      return flat?.[name] ?? null;
    };

    const one = async (tile: MetricTile, index: number): Promise<TileResult> => {
      const value = tile.value ?? {};
      // ---- a field of this record (or a one-hop path) ----
      const fieldName = typeof value.field === 'string' && !('aggregate' in value) ? value.field : undefined;
      if (fieldName !== undefined) {
        const path = parseReferencePath(fieldName);
        if (path) {
          const read = readReferencePath({ path, record: record ?? null, objectName, objectFields, perms: perms as any });
          if (read.status === 'refused') return { state: 'refused' };
          if (read.status === 'invalid' || read.status === 'empty') return { state: 'empty' };
          return valueResult(read.value);
        }
        if (objectName && !perms.checkField(objectName, fieldName, 'read')) return { state: 'refused' };
        return valueResult(record?.[fieldName], objectFields?.[fieldName]);
      }
      // ---- days since a field of this record ----
      const since = value.daysSince;
      if (since && !('aggregate' in since) && typeof since.field === 'string') {
        if (objectName && !perms.checkField(objectName, since.field, 'read')) return { state: 'refused' };
        return daysResult(record?.[since.field]);
      }
      // ---- an aggregate over tied rows, or days since one ----
      const agg: AggregateValue | undefined = aggregateOf(tile);
      if (!agg) return { state: 'empty' };
      if (!perms.can(agg.object, 'read')) return { state: 'refused' };
      if (agg.field && !perms.checkField(agg.object, agg.field, 'read')) return { state: 'refused' };
      const parent = stored(agg.relationshipValueField || 'id');
      // The parent's value is not known yet (its record is still loading): wait.
      if (parent === null || parent === undefined || parent === '') return LOADING;
      const combined = toFilterNodeSafely([
        { field: agg.relationshipField, operator: 'equals', value: parent },
        ...((authoredFilters[index] as unknown[] | null) ?? []),
      ]);
      if (!combined.ok) return { state: 'error' };
      try {
        const raw = await readAggregate(adapter, agg.object, {
          field: agg.field,
          function: agg.aggregate,
          filter: combined.node,
        });
        return value.daysSince ? daysResult(raw) : valueResult(raw, undefined, true);
      } catch (err) {
        return isRefusedFeedRead(err) ? { state: 'refused' } : { state: 'error' };
      }
    };

    const valueResult = (v: unknown, def?: any, measure = false): TileResult => {
      if (v === null || v === undefined || v === '') return { state: 'empty' };
      if (typeof v === 'object' && !Array.isArray(v)) {
        const named = (v as Record<string, unknown>).name ?? (v as Record<string, unknown>).label;
        return named === undefined ? { state: 'empty' } : { state: 'ok', value: named };
      }
      return { state: 'ok', value: measure && !Number.isNaN(Number(v)) ? Number(v) : v, fieldType: def?.type, currency: def?.currency };
    };
    const daysResult = (v: unknown): TileResult => {
      const days = wholeDaysSince(v, new Date(), zone);
      return days === null ? { state: 'empty' } : { state: 'ok', value: days, fieldType: 'days' };
    };

    // Tiles of one block are read together.
    Promise.all(tiles.map((tile, i) => one(tile, i))).then((all) => {
      if (!cancelled) setResults(all);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adapter, key, enabled, invalidation]);

  return results;
}

/** The aggregate a tile reads: its own, or the one under `daysSince`. */
function aggregateOf(tile: MetricTile): AggregateValue | undefined {
  const v = tile.value;
  if (!v) return undefined;
  if (typeof v.aggregate === 'string' && v.object && v.relationshipField) return v as AggregateValue;
  const s = v.daysSince;
  if (s && typeof s.aggregate === 'string' && s.object && s.relationshipField) return s as AggregateValue;
  return undefined;
}

function formatTile(
  result: Extract<TileResult, { state: 'ok' }>,
  tile: MetricTile,
  locale: string | undefined,
  tenantCurrency: string | undefined,
): string {
  const format: TileFormat =
    tile.format
    ?? (result.fieldType === 'days' ? 'days'
      : result.fieldType === 'currency' ? 'currency'
      : result.fieldType === 'percent' ? 'percent'
      : result.fieldType === 'date' || result.fieldType === 'datetime' ? 'date'
      : 'number');
  const v = result.value;
  if (format === 'date') return formatDate(v as string, undefined, { locale });
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  if (format === 'days') {
    try {
      return new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(n);
    } catch {
      return String(n);
    }
  }
  if (format === 'percent') return formatDisplayNumber(n, { style: 'percent', maximumFractionDigits: 1, locale });
  if (format === 'currency') {
    const currency = result.currency ?? tenantCurrency;
    return currency ? formatDisplayNumber(n, { currency, locale }) : formatDisplayNumber(n, { locale });
  }
  return formatDisplayNumber(n, { locale });
}

export const RecordMetricsRenderer: React.FC<RecordMetricsRendererProps> = ({ schema = {}, className, ...rest }) => {
  const tiles: MetricTile[] = Array.isArray(schema.tiles) ? schema.tiles : [];
  const locale = useDisplayLocale();
  const { currency: tenantCurrency } = useLocalization();
  const { t } = useDetailTranslation();
  const results = useTileResults(tiles, tiles.length > 0);
  const { 'data-obj-id': id, 'data-obj-type': type, style } = rest as Record<string, any>;
  const language = locale ?? 'en';

  if (tiles.length === 0) return null;
  return (
    <div
      className={cn('grid gap-3 grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]', className)}
      data-testid="record-metrics"
      data-obj-id={id}
      data-obj-type={type}
      style={style}
    >
      {tiles.map((tile, i) => {
        const result = results[i] ?? LOADING;
        const color: TileColor = tile.color ?? 'neutral';
        const label = pickLocalized(tile.label as never, language) || '';
        const description = tile.description ? pickLocalized(tile.description as never, language) : '';
        return (
          <div
            key={i}
            data-testid="record-metrics-tile"
            data-tile-state={result.state}
            data-color={color}
            className={cn('rounded-lg border bg-card px-4 py-3 flex flex-col gap-1', COLOR_CLASS[color])}
          >
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
              {tile.icon ? <LazyIcon name={tile.icon} data-icon={tile.icon} className="h-4 w-4" aria-hidden /> : null}
              <span data-testid="record-metrics-label">{label}</span>
            </div>
            {result.state === 'ok' ? (
              <div data-testid="record-metrics-value" className="text-2xl font-semibold tracking-tight tabular-nums">
                {formatTile(result, tile, locale, tenantCurrency)}
              </div>
            ) : result.state === 'refused' ? (
              <NoAccessMark />
            ) : result.state === 'empty' ? (
              <div data-testid="record-metrics-value" className="text-2xl font-semibold"><EmptyValue /></div>
            ) : result.state === 'error' ? (
              <div className="text-sm text-destructive" title={t('errors.unknown', { defaultValue: 'An unexpected error occurred.' })}>—</div>
            ) : (
              <div className="h-8 w-16 animate-pulse rounded bg-muted" aria-hidden />
            )}
            {description ? <div className="text-xs text-muted-foreground">{description}</div> : null}
          </div>
        );
      })}
    </div>
  );
};

export default RecordMetricsRenderer;
