// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D4] What a folder's filter must satisfy against ITS object: the
 * judgement `ListFolderSchema` cannot make because it needs the object.
 *
 * A folder filter is a `FilterCondition`. Its keys are field names (or
 * `field.path` into a lookup's related object, or `$and` / `$or` / `$not`
 * groups). A key that names no field of the object is refused BY NAME: an
 * unknown field in a stored filter would silently narrow to nothing, the
 * failure the engine's own filter admission refuses at read time.
 *
 * A condition on a related column is written the way the engine serves it, nested
 * beneath the lookup: `{ account: { type: 'a' } }`. The dotted form (`account.type`) is
 * REFUSED at save with the engine's own advice, because the engine refuses it at every
 * read (`INVALID_FIELD`, "nest the condition beneath the relation field"): a folder that
 * saves and can never be opened is the silent failure this check exists to prevent. The
 * nested form is walked through the related object's schema, to any depth, so an unknown
 * inner field is refused here, by name, rather than at the first read.
 */

import { FilterConditionSchema } from '@objectstack/spec/data';

/** The slice of an object schema this check reads. */
export interface FolderObjectSchema {
  fields?: Record<string, { type?: string; reference?: string; reference_to?: string } | undefined>;
}

export type FolderSchemaLookup = (object: string) => FolderObjectSchema | undefined;

export interface FolderFilterIssue {
  /** The offending key, as written. */
  field: string;
  message: string;
}

/** Fields every record has whether or not the object declares them. */
const IMPLICIT_FIELDS = new Set(['id', 'created_at', 'updated_at', 'organization_id']);

const GROUP_KEYS = new Set(['$and', '$or', '$not', '$nor']);

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function referenceOf(field: { reference?: string; reference_to?: string } | undefined): string | undefined {
  return field?.reference ?? field?.reference_to;
}

/**
 * Check `filter` against `objectName`. `getSchema` answers the schema of an
 * object (the engine's registry); an object it cannot answer for is refused
 * once, by name, for the root object only (a related object that is not
 * registered refuses the path that reaches it).
 */
export function validateFolderFilter(filter: unknown, objectName: string, getSchema: FolderSchemaLookup): FolderFilterIssue[] {
  const parsed = FilterConditionSchema.safeParse(filter);
  if (!parsed.success) {
    return [{ field: '(filter)', message: `The filter is not a valid FilterCondition: ${parsed.error.issues[0]?.message ?? 'invalid'}.` }];
  }
  const root = getSchema(objectName);
  if (!root) return [{ field: '(object)', message: `The object '${objectName}' is not registered, so a filter on it cannot be checked.` }];
  const issues: FolderFilterIssue[] = [];
  const walk = (node: unknown, object: string, prefix: string): void => {
    if (Array.isArray(node)) {
      for (const n of node) walk(n, object, prefix);
      return;
    }
    if (!isRecord(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (GROUP_KEYS.has(key)) {
        walk(value, object, prefix);
        continue;
      }
      if (key.startsWith('$')) continue; // an operator at this level is the engine's to judge
      const written = `${prefix}${key}`;
      const problem = resolvePath(key, object, getSchema);
      if (problem) {
        issues.push({ field: written, message: problem });
        continue;
      }
      if (key.includes('.')) {
        const [relation, ...rest] = key.split('.');
        issues.push({
          field: written,
          message: `'${key}' follows the relationship '${relation}' into another object as a dotted path, which the engine refuses at every read. Nest the condition beneath the relation field: { "${relation}": { "${rest.join('.')}": VALUE } }.`,
        });
        continue;
      }
      // A lookup holding a plain condition object (not an operator) is a nested relation: walk it in the related object.
      const field = getSchema(object)?.fields?.[key];
      const target = referenceOf(field);
      if ((field?.type === 'lookup' || field?.type === 'master_detail') && target && isRecord(value) && Object.keys(value).some((k) => !k.startsWith('$') || GROUP_KEYS.has(k))) {
        walk(value, target, `${written}.`);
      }
    }
  };
  walk(filter, objectName, '');
  return issues;
}

function resolvePath(path: string, objectName: string, getSchema: FolderSchemaLookup): string | undefined {
  const segments = path.split('.');
  let currentObject = objectName;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!;
    const schema = getSchema(currentObject);
    if (!schema) return `The path '${path}' reaches '${currentObject}', which is not a registered object.`;
    const field = schema.fields?.[segment];
    const last = i === segments.length - 1;
    if (!field) {
      if (last && IMPLICIT_FIELDS.has(segment)) return undefined;
      return i === 0
        ? `'${segment}' is not a field of '${currentObject}'.`
        : `'${segment}' is not a field of '${currentObject}' (reached through '${segments.slice(0, i).join('.')}').`;
    }
    if (last) return undefined;
    const target = referenceOf(field);
    if ((field.type !== 'lookup' && field.type !== 'master_detail') || !target) {
      return `'${segments.slice(0, i + 1).join('.')}' is not a lookup, so '${path}' cannot continue past it.`;
    }
    currentObject = target;
  }
  return undefined;
}
