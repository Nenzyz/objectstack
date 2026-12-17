/**
 * ADR-0158 D4.3 — the client required check judges only what the page draws
 * and the user can fill. Everything else is the server's (its refusal is the
 * backstop). One case per skipped row; each has a control that differs by one key.
 */
import { describe, it, expect } from 'vitest';
import { drawnFieldNames, requiredFieldErrors } from './recordCreateValidation';

const label = (n: string) => n;
const field = (extra: Record<string, unknown> = {}) => ({ type: 'text', required: true, ...extra });
const objectDef = (fields: Record<string, unknown>) => ({ name: 'o', fields });
const errorsFor = (fields: Record<string, any>, draft: Record<string, unknown> = {}, drawn: ReadonlySet<string> = new Set(Object.keys(fields))) =>
  requiredFieldErrors({ objectDef: objectDef(fields), draft, drawn, message: (f) => `${f} is required` });

describe('requiredFieldErrors', () => {
  it('control: a drawn, editable, required, empty text field is refused', () => {
    expect(errorsFor({ name: field() })).toEqual({ name: 'name is required' });
  });
  it('control: once it has a value it is not', () => {
    expect(errorsFor({ name: field() }, { name: 'x' })).toBeNull();
    expect(errorsFor({ name: field() }, { name: '   ' })).toEqual({ name: 'name is required' });
  });

  it('skips a field the page does not draw (a hook or the server fills it)', () => {
    expect(errorsFor({ name: field(), hooked: field() }, { name: 'x' }, new Set(['name']))).toBeNull();
    expect(errorsFor({ name: field(), hooked: field() }, { name: 'x' }, new Set(['name', 'hooked']))).toEqual({ hooked: 'hooked is required' });
  });
  it('skips a field with visibleWhen (the client cannot say whether it is shown)', () => {
    expect(errorsFor({ a: field({ visibleWhen: "record.k == 'x'" }) })).toBeNull();
  });
  it('skips hidden and readonly fields', () => {
    expect(errorsFor({ a: field({ hidden: true }) })).toBeNull();
    expect(errorsFor({ a: field({ readonly: true }) })).toBeNull();
    expect(errorsFor({ a: field({ readOnly: true }) })).toBeNull();
  });
  it('skips a stored-expression field (the engine computes it)', () => {
    expect(errorsFor({ a: field({ expression: 'a + b' }) })).toBeNull();
  });
  it("skips type 'formula', 'summary' and 'autonumber'", () => {
    for (const type of ['formula', 'summary', 'autonumber']) {
      expect(errorsFor({ a: field({ type }) })).toBeNull();
    }
  });
  it('a required boolean is always satisfied (the form seeds it false)', () => {
    expect(errorsFor({ a: field({ type: 'boolean' }) })).toBeNull();
    expect(errorsFor({ a: field({ type: 'boolean' }) }, { a: false })).toBeNull();
  });
  it('skips a server-resolved default (NOW(), CEL): the runtime-default exemption', () => {
    expect(errorsFor({ a: field({ type: 'datetime', defaultValue: 'NOW()' }) })).toBeNull();
    // control: a static default does not exempt an empty draft value
    expect(errorsFor({ a: field({ defaultValue: 'x' }) })).toEqual({ a: 'a is required' });
  });
  it('a field that is not required is never refused', () => {
    expect(errorsFor({ a: field({ required: false }) })).toBeNull();
  });
});

describe('drawnFieldNames', () => {
  const page = (components: unknown[]) => ({ type: 'record', regions: [{ name: 'main', components }] });
  it('reads the fields the details sections and the highlights name', () => {
    const p = page([
      { type: 'record:highlights', properties: { fields: ['h1'] } },
      { type: 'record:details', properties: { sections: [{ label: 'A', fields: ['a1', { name: 'a2' }] }, { label: 'B', fields: [{ field: 'b1' }] }] } },
    ]);
    expect([...(drawnFieldNames(p))].sort()).toEqual(['a1', 'a2', 'b1', 'h1']);
  });
  it('reads a details block that lists flat fields, at any depth', () => {
    const p = page([{ type: 'page:tabs', properties: { tabs: [{ label: 't', children: [{ type: 'record:details', properties: { fields: ['x', 'y'] } }] }] } }]);
    expect([...(drawnFieldNames(p))].sort()).toEqual(['x', 'y']);
  });
  it('N14 a bare details block draws only the object\'s highlightFields, never every field', () => {
    const def = { highlightFields: ['h1', 'h2'] };
    expect([...drawnFieldNames(page([{ type: 'record:details' }]), def)].sort()).toEqual(['h1', 'h2']);
  });
  it('N14 a bare details block on an object with no highlightFields draws nothing', () => {
    expect([...drawnFieldNames(page([{ type: 'record:details' }]), {})]).toEqual([]);
  });
  it('N14 a details block of only group sections adds no field of its own: highlightFields only', () => {
    const p = page([{ type: 'record:details', properties: { sections: [{ group: 'parties' }] } }]);
    expect([...drawnFieldNames(p, { highlightFields: ['h1'] })]).toEqual(['h1']);
  });
  it('N14 control: explicit fields are the body; highlightFields are not added to them', () => {
    const p = page([{ type: 'record:details', properties: { fields: ['x'] } }]);
    expect([...drawnFieldNames(p, { highlightFields: ['h1'] })]).toEqual(['x']);
  });
  it('N15 a section field entry carrying its own visibleWhen is not judged; a plain sibling is', () => {
    const p = page([{ type: 'record:details', properties: { sections: [{ label: 'S', fields: [
      'plain', { name: 'gated', visibleWhen: "record.k == 'x'" }, { field: 'gated2', visibleWhen: 'false' }, { name: 'objectform' },
    ] }] } }]);
    expect([...drawnFieldNames(p, {})].sort()).toEqual(['objectform', 'plain']);
  });
  it('a page with no details block draws no field', () => {
    expect([...drawnFieldNames(page([{ type: 'record:highlights', properties: { fields: ['h'] } }]))]).toEqual(['h']);
    expect([...drawnFieldNames(page([]))]).toEqual([]);
  });
});
