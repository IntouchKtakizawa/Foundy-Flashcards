import { beforeEach, describe, expect, it, vi } from 'vitest';
import { changedFields, draftKey, EMPTY, readDraft, rebase, toPatch, writeDraft, type FormState } from './draft';

const card: FormState = { ...EMPTY, question: 'Capital of France?', answer: 'Paris', tags: 'geo, eu' };
const key = draftKey('db', 'deck', 'card');

// Node 22+ ships its own half-configured localStorage that hides jsdom's.
const store = new Map<string, string>();
const fake = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: vi.fn((k: string, v: string) => void store.set(k, v)),
  removeItem: (k: string) => void store.delete(k),
};

describe('editor drafts', () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', fake);
  });

  it('patches only touched fields', () => {
    const stored = { ...card, question: 'Capital of France?  ' };
    expect(toPatch(stored, stored)).toEqual({});
    expect(toPatch(stored, { ...stored, answer: ' Lyon ' })).toEqual({ answer: 'Lyon' });
  });

  it('scopes keys by workspace and by new/existing card', () => {
    expect(draftKey('a', 'd', 'c')).not.toBe(draftKey('b', 'd', 'c'));
    expect(draftKey('a', 'd', undefined)).toBe('foundy:draft:a:new:d');
  });

  it('offers a draft and notices a newer saved card', () => {
    writeDraft(key, card, { ...card, answer: 'Par' });
    expect(readDraft(key, card)).toMatchObject({ newer: false, draft: { values: { answer: 'Par' } } });
    expect(readDraft(key, { ...card, answer: 'Paris, France' })?.newer).toBe(true);
    expect(readDraft(key, { ...card, question: 'Other' })?.newer).toBe(false);
  });

  it('drops a draft that matches the saved card, and unchanged forms leave none', () => {
    writeDraft(key, card, { ...card, answer: 'Lyon' });
    expect(readDraft(key, { ...card, answer: 'Lyon' })).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
    writeDraft(key, card, card);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('never stores images and survives a full quota', () => {
    writeDraft(key, card, { ...card, answer: 'x', questionImage: 'data:image/png;base64,AAAA' });
    expect(localStorage.getItem(key)).not.toContain('data:image');
    fake.setItem.mockImplementationOnce(() => {
      throw new DOMException('quota');
    });
    expect(writeDraft(key, card, { ...card, answer: 'y' })).toBe(false);
  });

  it('follows remote changes only in untouched fields', () => {
    const form = { ...card, answer: 'mine' };
    const out = rebase(card, form, { ...card, question: 'New?', answer: 'theirs' });
    expect(out.form).toMatchObject({ question: 'New?', answer: 'mine' });
    expect(out.base.answer).toBe('Paris');
    expect(changedFields(out.base, out.form)).toEqual(['answer']);
  });
});
