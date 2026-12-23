// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [S-FD1 / F4, spec D8 and D9] The pair a customization of a package lands in is
 * its APP's pair (ADR-0146 D3, amended 2026-11-06). Read off the listed
 * manifests, a member package (`app.team.orders`, which depends on the App
 * `app.vendor.crm`) names `app.vendor.crm.custom`, not the
 * `<member>.custom` the id rule spells for the member alone: that spelling
 * made Studio forget the draft after a reload and name two packages.
 */
import { describe, expect, it } from 'vitest';
import { customizationPairIdOf, listedCustomizationPairOf, type ListedPackageManifest } from './packages-io';

const entry = (id: string, manifest: Record<string, unknown>): [string, ListedPackageManifest] =>
  [id, { id, name: id, writable: false, manifest: { id, ...manifest } }];

const APP = 'app.vendor.crm';
const MEMBER = 'app.team.orders';
const list = (...extra: Array<[string, ListedPackageManifest]>) =>
  new Map<string, ListedPackageManifest>([
    entry(APP, { type: 'app', namespace: 'crm' }),
    entry(MEMBER, { dependencies: { [APP]: '*' }, namespace: 'team_orders' }),
    ...extra,
  ]);

describe('customizationPairIdOf (S-FD1)', () => {
  it('a member package of an App names the App\'s pair, listed or not', () => {
    expect(customizationPairIdOf(list(), MEMBER)).toBe(`${APP}.custom`);
    expect(listedCustomizationPairOf(list(), MEMBER)).toBeNull();
    expect(listedCustomizationPairOf(list(entry(`${APP}.custom`, { type: 'app' })), MEMBER)).toBe(`${APP}.custom`);
  });

  it('an App names its own pair', () => {
    expect(customizationPairIdOf(list(), APP)).toBe(`${APP}.custom`);
  });

  it('a package that declares no App is its own unit', () => {
    expect(customizationPairIdOf(list(entry('com.solo', { dependencies: {} })), 'com.solo')).toBe('com.solo.custom');
  });

  it('reaches the App through declared parents', () => {
    const deep = list(entry('app.tcrm.leaf', { dependencies: { [MEMBER]: '*' } }));
    expect(customizationPairIdOf(deep, 'app.tcrm.leaf')).toBe(`${APP}.custom`);
  });

  it('several Apps: the one holding the package\'s namespace, else none', () => {
    const two = list(
      entry('app.other', { type: 'app', namespace: 'other' }),
      entry('com.both', { dependencies: { [APP]: '*', 'app.other': '*' }, namespace: 'other' }),
      entry('com.lost', { dependencies: { [APP]: '*', 'app.other': '*' }, namespace: 'elsewhere' }),
    );
    expect(customizationPairIdOf(two, 'com.both')).toBe('app.other.custom');
    expect(customizationPairIdOf(two, 'com.lost')).toBeNull();
  });

  // CD1 review, finding 5 — the server still serves a per-member pair an earlier version created (ADR-0146 D3 merge question 12).
  it('a member with only a legacy `<member>.custom` pair listed reads that pair; the App pair wins when both are listed', () => {
    expect(listedCustomizationPairOf(list(entry(`${MEMBER}.custom`, { type: 'app' })), MEMBER)).toBe(`${MEMBER}.custom`);
    expect(
      listedCustomizationPairOf(list(entry(`${MEMBER}.custom`, { type: 'app' }), entry(`${APP}.custom`, { type: 'app' })), MEMBER),
    ).toBe(`${APP}.custom`);
  });
});
