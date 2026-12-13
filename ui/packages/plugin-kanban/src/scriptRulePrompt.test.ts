import { describe, it, expect } from 'vitest';
import { registerAllFields } from '@object-ui/fields';
import { considerScriptRules, collectScriptRulePromptFields } from './scriptRulePrompt';

registerAllFields();

const COND = 'record.stage.is_final && !record.stage.is_won && !has(record.close_reason)';
const rule = (o: Record<string, unknown> = {}) => ({
  type: 'script', name: 'r', message: 'A lost deal needs a reason', condition: COND, fields: ['close_reason'], ...o,
});
const FIELDS = { stage: { type: 'lookup' }, close_reason: { type: 'text', label: 'Reason' } };
const LOST = { id: 's9', code: '9_lost', is_final: true, is_won: false };
const WON = { id: 's8', code: '8_won', is_final: true, is_won: true };
const OPEN = { id: 's1', code: '1_new', is_final: false, is_won: false };
const run = (o: Record<string, unknown>) => collectScriptRulePromptFields({
  validations: [rule()], objectFields: FIELDS, record: { id: 'd1', stage: 's1' }, groupBy: 'stage',
  toColumnId: 's9', fromRow: OPEN, toRow: LOST, ...o,
} as never);

describe('script-rule prompt pass (ADR-0160 D4)', () => {
  it('considers only active, blocking, update rules reading through the lane field', () => {
    const v = [rule(), rule({ active: false }), rule({ severity: 'warning' }), rule({ events: ['insert'] }),
      rule({ condition: 'record.amount < 0' }), { type: 'format', field: 'x' }];
    expect(considerScriptRules(v, 'stage')).toHaveLength(1);
    expect(considerScriptRules(v, 'stage')[0].columns).toEqual(['is_final', 'is_won']);
  });
  it('prompts fields[0] when the target stage record makes the rule hold', () => {
    expect(run({}).fields.map((f) => f.name)).toEqual(['close_reason']);
  });
  it('does not prompt for a won stage, or when the field has a value, or when it held before', () => {
    expect(run({ toRow: WON }).fields).toEqual([]);
    expect(run({ record: { id: 'd1', stage: 's1', close_reason: 'x' } }).fields).toEqual([]);
    expect(run({ fromRow: LOST }).fields).toEqual([]);
  });
  it('is unevaluated (no prompt) when the target row is unreadable', () => {
    expect(run({ toRow: undefined }).fields).toEqual([]);
  });
});
