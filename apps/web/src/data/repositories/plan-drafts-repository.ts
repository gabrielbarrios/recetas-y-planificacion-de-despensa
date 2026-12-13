import type { LocalStore, Unsubscribe } from '@despensa/shared';
import type { PlanDraft } from '../local/records';

/** There is one plan in progress per account. */
export const NEW_PLAN_DRAFT_UID = 'new-plan';

export type PlanDraftContent = Omit<PlanDraft, 'uid' | 'updatedAt'>;

export interface PlanDraftsRepositoryOptions {
  store: LocalStore;
  now?: () => string;
}

/**
 * The plan being put together in "Nuevo plan" (OFFLINE_STRATEGY §2, table
 * `planDrafts`). It never leaves the device: no outbox, no sync state. It is
 * removed when the plan is accepted (by `PlansRepository.accept`, in the same
 * transaction) or when the user discards it.
 */
export class PlanDraftsRepository {
  private readonly store: LocalStore;
  private readonly now: () => string;

  constructor(options: PlanDraftsRepositoryOptions) {
    this.store = options.store;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /** The draft in progress; null when there is none. */
  async current(): Promise<PlanDraft | null> {
    return (await this.store.get<PlanDraft>('planDrafts', NEW_PLAN_DRAFT_UID)) ?? null;
  }

  async save(content: PlanDraftContent): Promise<PlanDraft> {
    const draft: PlanDraft = { ...content, uid: NEW_PLAN_DRAFT_UID, updatedAt: this.now() };
    await this.store.put<PlanDraft>('planDrafts', draft);
    return draft;
  }

  async discard(): Promise<void> {
    await this.store.delete('planDrafts', NEW_PLAN_DRAFT_UID);
  }

  /** Live draft: null while there is none. */
  observe(onChange: (draft: PlanDraft | null) => void): Unsubscribe {
    return this.store.observe<PlanDraft>('planDrafts', {}, (rows) => {
      onChange(rows.find((row) => row.uid === NEW_PLAN_DRAFT_UID) ?? null);
    });
  }
}
