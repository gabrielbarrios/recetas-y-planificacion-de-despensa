import { describe, expect, it } from 'vitest';
import { classifyConflict, conflictChoices, isRemoteDeleted, remoteVersionOf } from './conflicts';

describe('classifyConflict', () => {
  it('an edit against a live server record was edited on both sides', () => {
    const conflict = { remote: { uid: 'a', version: 3, deletedAt: null } };
    expect(classifyConflict({ type: 'upsert' }, conflict)).toBe('both-edited');
    expect(isRemoteDeleted(conflict)).toBe(false);
    expect(remoteVersionOf(conflict)).toBe(3);
  });

  it('an edit against a record deleted on the server', () => {
    const conflict = { remote: { uid: 'a', version: 4, deletedAt: '2026-12-12T10:00:00.000Z' } };
    expect(classifyConflict({ type: 'upsert' }, conflict)).toBe('edited-here-deleted-there');
    expect(isRemoteDeleted(conflict)).toBe(true);
  });

  it('a deletion the server refused was edited there', () => {
    const conflict = { remote: { uid: 'a', version: 2, deletedAt: null } };
    expect(classifyConflict({ type: 'delete' }, conflict)).toBe('deleted-here-edited-there');
  });

  it('copes with a server that did not say what it has', () => {
    expect(classifyConflict({ type: 'upsert' }, { remote: null })).toBe('both-edited');
    expect(remoteVersionOf({ remote: null })).toBeNull();
  });
});

describe('conflictChoices', () => {
  it('offers to keep both only for a recipe edited on two devices', () => {
    expect(conflictChoices('both-edited', 'recipe')).toEqual([
      'keep-mine',
      'keep-theirs',
      'keep-both',
    ]);
    expect(conflictChoices('both-edited', 'store')).toEqual(['keep-mine', 'keep-theirs']);
    expect(conflictChoices('both-edited', 'pantry-plan')).toEqual(['keep-mine', 'keep-theirs']);
    expect(conflictChoices('edited-here-deleted-there', 'recipe')).toEqual([
      'keep-mine',
      'keep-theirs',
    ]);
    expect(conflictChoices('deleted-here-edited-there', 'recipe')).toEqual([
      'keep-mine',
      'keep-theirs',
    ]);
  });
});
