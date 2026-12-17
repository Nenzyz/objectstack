// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { regionOffer } from './PageBlockCanvas';

describe('profile-rail region offer', () => {
  it('offers header, sidebar and main on an empty page — aside since ADR-0168 D6, never footer', () => {
    const offer = regionOffer({ template: 'profile-rail' }, []);
    expect(offer.known).toBe(true);
    expect(offer.slots).toEqual(['header', 'sidebar', 'main', 'aside']);
    expect(offer.gridCell).toBeNull();
  });

  it('stops offering a slot a region already fills', () => {
    const offer = regionOffer({ template: 'profile-rail' }, [{ name: 'sidebar', components: [] }]);
    expect(offer.slots).toEqual(['header', 'main', 'aside']);
  });
});
