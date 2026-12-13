import { describe, it, expect } from 'vitest';
import { RecordPathProps } from './component.zod';

describe('ADR-0160 — RecordPathProps over a lookup', () => {
  it('accepts stageKey, a stage without a label, color and alternativeOf', () => {
    const parsed = RecordPathProps.parse({
      statusField: 'stage',
      stageKey: 'code',
      allowStageChange: true,
      stages: [
        { value: 'new', color: '#94a3b8' },
        { value: 'on_hold', alternativeOf: 'new', color: '#abc' },
        { value: 'won', terminal: 'won' },
        { value: 'lost', terminal: 'lost', alternativeOf: 'won', label: { en: 'Lost', 'uk-UA': 'Програно' } },
      ],
    });
    expect(parsed.stageKey).toBe('code');
    expect(parsed.stages?.[0]).toEqual({ value: 'new', color: '#94a3b8' });
  });

  it('a select path with labels parses as before', () => {
    expect(RecordPathProps.parse({ statusField: 'status', stages: [{ value: 'a', label: 'A' }] }).stages).toEqual([
      { value: 'a', label: 'A' },
    ]);
  });

  it.each(['red', '#12345', '#GGGGGG', '94a3b8'])('refuses the color %s', (color) => {
    expect(RecordPathProps.safeParse({ statusField: 's', stages: [{ value: 'a', color }] }).success).toBe(false);
  });

  it('still refuses an unknown key on a stage', () => {
    expect(RecordPathProps.safeParse({ statusField: 's', stages: [{ value: 'a', colour: '#fff' }] }).success).toBe(false);
  });
});
