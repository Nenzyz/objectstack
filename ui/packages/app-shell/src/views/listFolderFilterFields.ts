// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Filter builder's field choices for a list folder's editor (ADR-0159
 * D11): the object's fields the reader may read, hidden ones left out, each as
 * the builder describes a field (name, label, type, select options, lookup
 * target). The list's own Filter panel derives the same from the same
 * definition; a folder's condition is judged by the server against the
 * object's fields, so a field the editor offers is one the server accepts.
 */

import type { FilterBuilderProps } from '@object-ui/components';

type FilterField = NonNullable<FilterBuilderProps['fields']>[number];

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function optionsOf(raw: unknown): FilterField['options'] {
  if (Array.isArray(raw)) {
    return raw.map((o) => {
      const r: Record<string, unknown> = isRecord(o) ? o : { value: o };
      return { value: String(r.value ?? o), label: typeof r.label === 'string' ? r.label : String(r.value ?? o) };
    });
  }
  if (isRecord(raw)) {
    return Object.entries(raw).map(([value, meta]) => ({ value, label: isRecord(meta) && typeof meta.label === 'string' ? meta.label : value }));
  }
  return undefined;
}

export function folderFilterFields(
  fields: Record<string, unknown> | undefined,
  canRead: (field: string) => boolean,
): FilterField[] {
  if (!fields) return [];
  const out: FilterField[] = [];
  for (const [name, def] of Object.entries(fields)) {
    const f = isRecord(def) ? def : {};
    if (f.hidden === true || !canRead(name)) continue;
    const options = optionsOf(f.options);
    out.push({
      value: name,
      label: typeof f.label === 'string' && f.label ? f.label : name,
      type: typeof f.type === 'string' ? f.type : 'text',
      ...(options ? { options } : {}),
      ...(typeof f.reference === 'string' ? { referenceTo: f.reference } : {}),
      ...(typeof f.displayField === 'string' ? { displayField: f.displayField } : {}),
    });
  }
  return out;
}
