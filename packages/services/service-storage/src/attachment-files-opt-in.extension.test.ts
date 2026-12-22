// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { installAttachmentFilesOptInGate } from './attachment-files-opt-in.js';

type Handler = (ctx: unknown) => unknown;

function setup() {
  const r = new SchemaRegistry({ multiTenant: false });
  r.logLevel = 'silent';
  const f = { title: { name: 'title', type: 'text', label: 'Title' } };
  r.registerObject({ name: 'ext_target', label: 'T', fields: f } as never, 'com.a', undefined, 'own');
  r.registerObject({ name: 'plain_target', label: 'P', enable: { files: false }, fields: f } as never, 'com.a', undefined, 'own');
  r.registerObjectExtension({ extend: 'ext_target', enable: { files: true } } as never, 'com.b');
  const hooks: Handler[] = [];
  installAttachmentFilesOptInGate({
    registerHook: (_e: string, fn: Handler) => { hooks.push(fn); },
    getSchema: (n: string) => r.getObject(n),
  });
  return hooks;
}
const write = (parent: string) => ({ input: { data: { parent_object: parent, parent_id: 'r1' } }, session: { isSystem: true } });

describe('attachment opt-in through objectExtensions enable.files', () => {
  it('attach onto an extended object succeeds for the system caller', async () => {
    const hooks = setup();
    for (const fn of hooks) await expect(fn(write('ext_target'))).resolves.toBeUndefined();
  });

  it('attach onto an unextended files:false object answers 403 FILES_DISABLED', async () => {
    const hooks = setup();
    for (const fn of hooks) {
      await expect(fn(write('plain_target'))).rejects.toMatchObject({ code: 'FILES_DISABLED', status: 403 });
    }
  });
});
