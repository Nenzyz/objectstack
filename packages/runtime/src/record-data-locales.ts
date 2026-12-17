// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0169 O1] Hand the stack's declared `i18n` to the engine, so the locales a
 * `translatable` field holds (the base data locale and the supported locales)
 * are known where records are read and written. Read off the bundle the way
 * `AppPlugin.resolveSeedLocale` and `loadTranslations` read it: `i18n` is an
 * envelope key, with the legacy nested-manifest fallback.
 *
 * Guarded on "declared something" like the i18n service's own setters: several
 * AppPlugins can share one kernel, and an app that declares no supported
 * locales must not clear what another app declared. An engine that cannot take
 * it (absent, or too old) is left alone, and every translatable field stays on
 * its column.
 */

import type { PluginContext } from '@objectstack/core';

interface I18nDeclaration {
  defaultLocale?: unknown;
  sourceLocale?: unknown;
  supportedLocales?: unknown;
}

export function declareRecordDataLocales(ctx: PluginContext, bundle: any): void {
  const i18n = (bundle?.i18n || (bundle?.manifest || bundle)?.i18n) as I18nDeclaration | undefined;
  const supported = Array.isArray(i18n?.supportedLocales)
    ? (i18n!.supportedLocales as unknown[]).filter((l): l is string => typeof l === 'string' && l.length > 0)
    : [];
  if (supported.length === 0) return;
  let engine: { setRecordDataLocales?: (i18n: unknown) => void } | undefined;
  try {
    engine = ctx.getService<{ setRecordDataLocales?: (i18n: unknown) => void }>('objectql');
  } catch {
    return;
  }
  if (typeof engine?.setRecordDataLocales !== 'function') return;
  engine.setRecordDataLocales({
    defaultLocale: typeof i18n!.defaultLocale === 'string' ? i18n!.defaultLocale : undefined,
    sourceLocale: typeof i18n!.sourceLocale === 'string' ? i18n!.sourceLocale : undefined,
    supportedLocales: supported,
  });
  ctx.logger.debug('[i18n] Declared the record data locales to the engine', { supportedLocales: supported });
}
