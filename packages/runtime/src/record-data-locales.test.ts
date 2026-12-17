// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [ADR-0169 O1] The stack's declared `i18n` reaches the engine, so a
// `translatable` field is not inert on a real boot. Read off the bundle the way
// the seed locale and the i18n service read it (an envelope key, with the legacy
// nested-manifest fallback), and handed over only when something was declared.

import { describe, expect, it, vi } from 'vitest';
import { declareRecordDataLocales } from './record-data-locales.js';

const ctxWith = (engine: unknown) => ({
  getService: (name: string) => {
    if (name !== 'objectql') throw new Error('no service');
    return engine;
  },
  logger: { debug: vi.fn(), warn: vi.fn() },
}) as any;

describe('declareRecordDataLocales (ADR-0169 O1)', () => {
  it('hands the declared i18n to the engine', () => {
    const engine = { setRecordDataLocales: vi.fn() };
    declareRecordDataLocales(ctxWith(engine), { i18n: { defaultLocale: 'en', supportedLocales: ['en', 'uk-UA'] } });
    expect(engine.setRecordDataLocales).toHaveBeenCalledWith({ defaultLocale: 'en', sourceLocale: undefined, supportedLocales: ['en', 'uk-UA'] });
  });

  it('reads the legacy nested-manifest spelling', () => {
    const engine = { setRecordDataLocales: vi.fn() };
    declareRecordDataLocales(ctxWith(engine), { manifest: { i18n: { defaultLocale: 'de-DE', sourceLocale: 'en', supportedLocales: ['en', 'de-DE'] } } });
    expect(engine.setRecordDataLocales).toHaveBeenCalledWith({ defaultLocale: 'de-DE', sourceLocale: 'en', supportedLocales: ['en', 'de-DE'] });
  });

  it('declares nothing for an app with no i18n block (one app must not clear another\'s)', () => {
    const engine = { setRecordDataLocales: vi.fn() };
    declareRecordDataLocales(ctxWith(engine), {});
    declareRecordDataLocales(ctxWith(engine), { i18n: { defaultLocale: 'en' } });
    expect(engine.setRecordDataLocales).not.toHaveBeenCalled();
  });

  it('is a no-op when the engine is absent or too old to take it', () => {
    expect(() => declareRecordDataLocales(ctxWith(undefined), { i18n: { supportedLocales: ['en', 'uk-UA'] } })).not.toThrow();
    expect(() => declareRecordDataLocales(ctxWith({}), { i18n: { supportedLocales: ['en', 'uk-UA'] } })).not.toThrow();
  });
});
