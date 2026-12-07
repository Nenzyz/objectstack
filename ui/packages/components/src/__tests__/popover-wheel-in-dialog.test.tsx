/**
 * Regression: a Popover opened inside a modal Dialog must let the wheel scroll
 * its list. Real Radix Dialog (react-remove-scroll) + real Popover; jsdom has no
 * layout, so the list's scroll geometry is stubbed.
 */
import * as React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/dialog';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';

describe('Popover inside modal Dialog', () => {
  it('does not cancel wheel events on a scrollable popover list', async () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>t</DialogTitle>
          <DialogDescription>d</DialogDescription>
          <Popover open>
            <PopoverTrigger>open</PopoverTrigger>
            <PopoverContent>
              <div data-testid="list" style={{ overflowY: 'auto', maxHeight: 100 }}>
                <div data-testid="row">row</div>
              </div>
            </PopoverContent>
          </Popover>
        </DialogContent>
      </Dialog>,
    );
    const list = await screen.findByTestId('list');
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 400 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 100 });
    for (const target of [list, screen.getByTestId('row')]) {
      const ev = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
      target.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
  });
});
