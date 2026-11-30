// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { ObjectExtensionSchema } from './object.zod';

describe('ObjectExtensionSchema `enable` — additive `files` only', () => {
  it('parses { extend, enable: { files: true } }', () => {
    const r = ObjectExtensionSchema.safeParse({ extend: 'x', enable: { files: true } });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.enable).toEqual({ files: true });
  });

  it('parses an extension without `enable`', () => {
    expect(ObjectExtensionSchema.safeParse({ extend: 'x' }).success).toBe(true);
  });

  it('refuses files: false — an extension may only switch the attachment panel on', () => {
    const r = ObjectExtensionSchema.safeParse({ extend: 'x', enable: { files: false } });
    expect(r.success).toBe(false);
  });

  it('refuses trackHistory: true', () => {
    const r = ObjectExtensionSchema.safeParse({ extend: 'x', enable: { trackHistory: true } });
    expect(r.success).toBe(false);
  });

  it('refuses an unknown key under enable', () => {
    const r = ObjectExtensionSchema.safeParse({ extend: 'x', enable: { files: true, bogus: true } });
    expect(r.success).toBe(false);
  });
});
