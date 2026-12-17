/**
 * ADR-0158 D4 — the record-level inline-edit session in CREATE mode.
 *
 * The session starts already editing (there is nothing to "enter"), Save is ONE
 * insert of the base values (defaults and prefill) with the staged draft over
 * them, Cancel and Esc hand control to the host and write nothing, a refusal is
 * the server's and is shown beside the field it names.
 *
 * CD-AC16: (d) prefill is submitted, (e) the server's refusal is presented,
 * (f) one insert and a hand-off, (g) cancel discards.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { InlineEditProvider, useInlineEdit } from '@object-ui/react';
import { InlineEditSaveBar } from '../InlineEditSaveBar';

function Stage() {
  const inline = useInlineEdit()!;
  return (
    <>
      <button onClick={() => inline.setField('name', 'Acme')}>stage-name</button>
      <button onClick={() => inline.setField('status', 'won')}>stage-status</button>
      <span data-testid="editing">{String(inline.editing)}</span>
      <span data-testid="draft">{JSON.stringify(inline.draft)}</span>
      <span data-testid="field-error">{inline.fieldErrors?.name ?? ''}</span>
    </>
  );
}

function setup(over: Partial<{ submit: any; onCreated: any; onCancel: any; validate: any }> = {}) {
  const submit = over.submit ?? vi.fn(async (v: any) => ({ id: 'new-1', ...v }));
  const onCreated = over.onCreated ?? vi.fn();
  const onCancel = over.onCancel ?? vi.fn();
  const update = vi.fn();
  render(
    <InlineEditProvider creating>
      <Stage />
      <InlineEditSaveBar
        dataSource={{ update }}
        objectName="contract"
        fieldLabelFor={(n) => ({ name: 'Name' }[n as 'name'] ?? n)}
        create={{ values: { account: 'a1', status: 'draft' }, submit, onCreated, onCancel, validate: over.validate }}
      />
    </InlineEditProvider>,
  );
  return { submit, onCreated, onCancel, update };
}

describe('InlineEditSaveBar in create mode', () => {
  it('is drawn at once: the session starts editing', () => {
    setup();
    expect(screen.getByTestId('editing').textContent).toBe('true');
    expect(screen.getByRole('button', { name: /save/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /cancel/i })).toBeTruthy();
  });

  it('control: without `creating` the bar draws nothing until a field is entered', () => {
    render(
      <InlineEditProvider>
        <InlineEditSaveBar dataSource={{}} objectName="contract" />
      </InlineEditProvider>,
    );
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
  });

  it('Save with nothing staged still inserts the base values (prefill and defaults), once', async () => {
    const { submit, onCreated, update } = setup();
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith({ account: 'a1', status: 'draft' });
    expect(update).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-1' }));
  });

  it('the staged draft wins over the base values', async () => {
    const { submit, onCreated } = setup();
    fireEvent.click(screen.getByText('stage-name'));
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(submit).toHaveBeenCalledWith({ account: 'a1', status: 'draft', name: 'Acme' });
  });

  it('a double click inserts once', async () => {
    let release!: (v: any) => void;
    const submit = vi.fn(() => new Promise((r) => { release = r; }));
    const { onCreated } = setup({ submit });
    const save = screen.getByRole('button', { name: /save/i });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(submit).toHaveBeenCalledTimes(1);
    release({ id: 'x' });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
  });

  it('Cancel hands over to the host, writes nothing, and keeps nothing staged', () => {
    const { submit, onCancel } = setup();
    fireEvent.click(screen.getByText('stage-name'));
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByTestId('draft').textContent).toBe('{}');
    expect(screen.getByTestId('editing').textContent).toBe('true');
  });

  it('Esc cancels like the button', () => {
    const { onCancel, submit } = setup();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
  });

  it("a refusal is the server's, shown beside the field it names, and the page stays", async () => {
    const refusal = {
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: { code: 'VALIDATION_FAILED', fields: [{ field: 'name', message: 'Name is required' }] },
    };
    const submit = vi.fn(async () => { throw refusal; });
    const { onCreated } = setup({ submit });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(screen.getByTestId('field-error').textContent).toBe('Name is required'));
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /save/i })).toBeTruthy();
    // and a second attempt is possible
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
  });

  it('a staged edit of a key that also has a base value is what is sent (draft beats default)', async () => {
    const { submit, onCreated } = setup();
    fireEvent.click(screen.getByText('stage-status'));
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(submit).toHaveBeenCalledWith({ account: 'a1', status: 'won' });
  });

  it('validate: a refusal is shown beside the field and nothing is sent', async () => {
    const validate = vi.fn((v: any) => (v.name ? null : { name: 'Name is required' }));
    const { submit, onCreated } = setup({ validate });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(screen.getByTestId('field-error').textContent).toBe('Name is required'));
    expect(validate).toHaveBeenCalledWith({ account: 'a1', status: 'draft' });
    expect(submit).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    // fixed, the insert goes out
    fireEvent.click(screen.getByText('stage-name'));
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith({ account: 'a1', status: 'draft', name: 'Acme' });
  });
});
