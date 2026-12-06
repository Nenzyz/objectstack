// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { regionOffer } from './PageBlockCanvas';

describe('profile-rail region offer', () => {
  it('offers header, sidebar and main on an empty page — never aside or footer', () => {
    const offer = regionOffer({ template: 'profile-rail' }, []);
    expect(offer.known).toBe(true);
    expect(offer.slots).toEqual(['header', 'sidebar', 'main']);
    expect(offer.gridCell).toBeNull();
  });

  it('stops offering a slot a region already fills', () => {
    const offer = regionOffer({ template: 'profile-rail' }, [{ name: 'sidebar', components: [] }]);
    expect(offer.slots).toEqual(['header', 'main']);
  });
});
