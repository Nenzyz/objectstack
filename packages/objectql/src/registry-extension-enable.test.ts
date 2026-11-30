// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An object extension may add `enable.files: true` to the object it extends —
 * additive only: every other base flag is kept, and an extender never clears one.
 */
import { describe, it, expect } from 'vitest';
import { SchemaRegistry } from './registry.js';

const BASE = 'com.acme.crm';
const A = 'com.acme.crm.custom';
const B = 'com.partner.crm-ext';

const TASK = {
  name: 'crm_task',
  label: 'Task',
  enable: { trackHistory: true, apiEnabled: true, files: false },
  fields: { title: { name: 'title', type: 'text', label: 'Title' } },
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const registry = (): SchemaRegistry => {
  const r = new SchemaRegistry({ multiTenant: false });
  r.logLevel = 'silent';
  r.registerObject(clone(TASK) as never, BASE, undefined, 'own');
  return r;
};
const enableOf = (r: SchemaRegistry) => (r.getObject('crm_task') as unknown as { enable?: Record<string, unknown> }).enable;

describe('objectExtensions enable.files', () => {
  it('merged definition reads files === true and keeps every other base flag', () => {
    const r = registry();
    r.registerObjectExtension({ extend: 'crm_task', enable: { files: true } } as never, A);
    expect(enableOf(r)).toEqual({ trackHistory: true, apiEnabled: true, files: true });
  });

  it('two extenders declaring it are idempotent', () => {
    const r = registry();
    r.registerObjectExtension({ extend: 'crm_task', enable: { files: true } } as never, A);
    r.registerObjectExtension({ extend: 'crm_task', enable: { files: true } } as never, B);
    expect(enableOf(r)).toEqual({ trackHistory: true, apiEnabled: true, files: true });
  });

  it('an extension without enable leaves the base untouched', () => {
    const r = registry();
    r.registerObjectExtension({ extend: 'crm_task', label: 'Work' } as never, A);
    expect(enableOf(r)).toEqual(TASK.enable);
  });

  it('a base with no enable block gains { files: true } only', () => {
    const r = new SchemaRegistry({ multiTenant: false });
    r.logLevel = 'silent';
    r.registerObject({ name: 'crm_task', label: 'Task', fields: TASK.fields } as never, BASE, undefined, 'own');
    r.registerObjectExtension({ extend: 'crm_task', enable: { files: true } } as never, A);
    expect(enableOf(r)?.files).toBe(true);
  });

  it('a tenant-authored base yields (ADR-0029 D9.2a): the tenant\'s files:false stays', () => {
    const r = new SchemaRegistry({ multiTenant: false });
    r.logLevel = 'silent';
    const owner = { ...clone(TASK), enable: { ...TASK.enable, files: true } };
    r.registerObject(clone(owner) as never, BASE, undefined, 'own');
    r.registerObject({ ...clone(owner), enable: { ...owner.enable, files: false }, _provenance: 'org' } as never, BASE, undefined, 'overlay');
    r.registerObjectExtension({ extend: 'crm_task', enable: { files: true } } as never, A);
    expect(enableOf(r)?.files).toBe(false);
  });
});
