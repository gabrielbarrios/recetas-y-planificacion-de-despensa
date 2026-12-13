// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { createTestWorkspace, type TestWorkspace } from '@/test/harness';
import { DexieLocalStore } from '../local/dexie-store';
import type { PlanDraft } from '../local/records';
import { PlanDraftsRepository, type PlanDraftContent } from './plan-drafts-repository';

const CONTENT: PlanDraftContent = {
  step: 'review',
  config: {
    name: 'Semana del 7 dic 2026',
    nameEdited: false,
    planType: 'week',
    startDate: '2026-12-07',
    endDate: '2026-12-13',
    mealTypes: ['comida', 'cena'],
    filters: { durationMin: null, durationMax: 60, difficulties: ['easy'], costs: [] },
  },
  meals: [
    { date: '2026-12-07', mealType: 'comida', recipeUid: '11111111-1111-4111-8111-111111111111' },
    { date: '2026-12-07', mealType: 'cena', recipeUid: null },
  ],
};

describe('PlanDraftsRepository', () => {
  let ws: TestWorkspace;

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('there is no draft until one is saved', async () => {
    ws = createTestWorkspace();
    expect(await ws.planDrafts.current()).toBeNull();
  });

  it('keeps the draft across a restart of the app, and never queues it', async () => {
    ws = createTestWorkspace();
    await ws.planDrafts.save(CONTENT);
    await ws.store.close();

    // The same database opened again, as after closing and reopening the app.
    const reopened = new DexieLocalStore(ws.databaseName);
    const drafts = new PlanDraftsRepository({ store: reopened });

    expect(await drafts.current()).toMatchObject(CONTENT);
    expect(await reopened.query('outbox')).toEqual([]);
    ws = { ...ws, store: reopened };
  });

  it('saving again replaces the draft: there is one per account', async () => {
    ws = createTestWorkspace();
    await ws.planDrafts.save(CONTENT);
    await ws.planDrafts.save({ ...CONTENT, step: 'configure', meals: null });

    expect(await ws.store.query<PlanDraft>('planDrafts')).toHaveLength(1);
    expect(await ws.planDrafts.current()).toMatchObject({ step: 'configure', meals: null });
  });

  it('discarding removes it and tells whoever is watching', async () => {
    ws = createTestWorkspace();
    const seen: Array<string | null> = [];
    const stop = ws.planDrafts.observe((draft) => seen.push(draft?.config.name ?? null));
    await ws.planDrafts.save(CONTENT);
    await expect.poll(() => seen.at(-1)).toBe('Semana del 7 dic 2026');

    await ws.planDrafts.discard();

    await expect.poll(() => seen.at(-1)).toBeNull();
    expect(await ws.planDrafts.current()).toBeNull();
    stop();
  });
});
