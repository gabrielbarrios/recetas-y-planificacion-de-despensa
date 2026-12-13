import {
  EMPTY_RECIPE_FILTERS,
  META_KEYS,
  localDateKey,
  toPublicRecipesQuery,
  type LocalStore,
  type MetaRow,
  type RecipeFilters,
} from '@despensa/shared';
import type { PublicRecipeSummary, PublicRecipesPage } from '@despensa/types';
import { PUBLIC_RECIPES_PAGE_SIZE, publicRecipesPageSchema } from '@despensa/validation';
import { isApiError, isNetworkError } from '../api/errors';
import type { PublicRecipesApi } from '../api/public-recipes-api';

/** Why a remote read failed, in the terms a screen explains it. */
export interface RemoteError {
  kind: 'network' | 'rate-limited' | 'server';
  /** Seconds the server asked to wait (429 with Retry-After); null when unknown. */
  retryAfterSeconds: number | null;
}

export function toRemoteError(error: unknown): RemoteError {
  if (isNetworkError(error)) return { kind: 'network', retryAfterSeconds: null };
  if (isApiError(error) && error.status === 429) {
    return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
  }
  return { kind: 'server', retryAfterSeconds: null };
}

export interface PublicSearchState {
  /** The filters as the user last left them; what the panel shows. */
  filters: RecipeFilters;
  /** `idle`: nothing was asked yet. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  items: PublicRecipeSummary[];
  /** Matches on the server, as of the last page received. */
  total: number;
  hasMore: boolean;
  /** Set with status `error`. */
  error: RemoteError | null;
  loadingMore: boolean;
  /** The last "load more" failed; the results already shown stay. */
  loadMoreError: RemoteError | null;
  /** Cards appended by the last "load more"; `id` changes on every append. */
  lastAdded: { id: number; from: number; count: number } | null;
}

/** Value of the `search.dailySelection` meta row (OFFLINE_STRATEGY §10). */
interface DailySearchSelection {
  date: string;
  page: PublicRecipesPage;
}

export interface PublicRecipeSearchOptions {
  api: Pick<PublicRecipesApi, 'search'>;
  store: LocalStore;
  now?: () => Date;
  /** Wait after the last keystroke before a name search is sent (DESIGN_SYSTEM §6.6). */
  debounceMs?: number;
}

const INITIAL_STATE: PublicSearchState = {
  filters: EMPTY_RECIPE_FILTERS,
  status: 'idle',
  items: [],
  total: 0,
  hasMore: false,
  error: null,
  loadingMore: false,
  loadMoreError: null,
  lastAdded: null,
};

const sameFilters = (a: RecipeFilters, b: RecipeFilters) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The Buscar section's state (USER_FLOWS §7, TASKS 3.6). Framework-free, one
 * per open account, so results and filters survive going into a recipe and
 * back. React reads it through `subscribe` / `getState`.
 *
 * - Only the answer to the latest question is ever shown: a new question
 *   cancels the requests in flight and whatever still arrives is dropped.
 * - Typing a name waits `debounceMs`; any other filter asks at once.
 * - Without filters the server orders by `seed` = today's local date, and the
 *   first page of the day is kept on the device, so the initial selection
 *   changes at most once a day and costs one request.
 * - Pages are appended by `loadMore()`, 18 at a time.
 */
export class PublicRecipeSearch {
  private state: PublicSearchState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private readonly now: () => Date;
  private readonly debounceMs: number;

  /** Identifies the current question; anything from an older one is ignored. */
  private generation = 0;
  private abort: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Filters and seed of the question on screen (or being asked). */
  private asked: { filters: RecipeFilters; seed: string } | null = null;
  private page = 0;
  private appendCount = 0;
  private disposed = false;

  constructor(private readonly options: PublicRecipeSearchOptions) {
    this.now = options.now ?? (() => new Date());
    this.debounceMs = options.debounceMs ?? 400;
  }

  getState = (): PublicSearchState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * The section is on screen and there is a connection: asks whatever is
   * pending (first visit, filters changed while away, a failed attempt, or a
   * new day for the initial selection).
   */
  start(): void {
    const { status, filters } = this.state;
    if (this.disposed || status === 'loading') return;
    const outdated =
      !this.asked ||
      !sameFilters(this.asked.filters, filters) ||
      (this.usesSeed(this.asked.filters) && this.asked.seed !== localDateKey(this.now()));
    if (status === 'idle' || status === 'error' || outdated) void this.ask();
  }

  /** The section left the screen (or the connection dropped): nothing new is asked. */
  pause(): void {
    this.clearTimer();
  }

  /** Changes the filters. A change of the name alone is sent after the debounce. */
  setFilters(next: RecipeFilters): void {
    const previous = this.state.filters;
    if (this.disposed || sameFilters(previous, next)) return;
    this.set({ filters: next });
    this.clearTimer();

    if (this.asked && sameFilters(this.asked.filters, next) && this.state.status !== 'error') {
      // Back to what is already on screen (typed and erased): nothing to ask.
      return;
    }
    const onlyName = sameFilters({ ...previous, name: '' }, { ...next, name: '' });
    if (onlyName) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.ask();
      }, this.debounceMs);
    } else {
      void this.ask();
    }
  }

  /** Enter in the name field: send what is typed without waiting. */
  submit(): void {
    if (!this.timer) return;
    this.clearTimer();
    void this.ask();
  }

  /** Tries again whatever failed last: the search itself or the next page. */
  retry(): void {
    if (this.disposed) return;
    if (this.state.status === 'error') void this.ask();
    else if (this.state.loadMoreError) void this.loadMore();
  }

  /** Appends the next page. Ignored while one is on its way or there is none. */
  async loadMore(): Promise<void> {
    const { status, hasMore, loadingMore } = this.state;
    if (status !== 'ready' || !hasMore || loadingMore || !this.asked || !this.abort) return;
    const generation = this.generation;
    const signal = this.abort.signal;
    const page = this.page + 1;
    this.set({ loadingMore: true, loadMoreError: null });

    let answer: PublicRecipesPage;
    try {
      answer = await this.options.api.search(
        toPublicRecipesQuery(this.asked.filters, {
          page,
          pageSize: PUBLIC_RECIPES_PAGE_SIZE,
          seed: this.asked.seed,
        }),
        signal,
      );
    } catch (error) {
      if (generation !== this.generation || signal.aborted) return;
      this.set({ loadingMore: false, loadMoreError: toRemoteError(error) });
      return;
    }
    if (generation !== this.generation) return;

    // With filters the results are live: a recipe may have moved between pages.
    const known = new Set(this.state.items.map((item) => item.uid));
    const added = answer.data.filter((item) => !known.has(item.uid));
    this.page = page;
    this.appendCount += 1;
    this.set({
      items: [...this.state.items, ...added],
      total: answer.meta.total,
      hasMore: answer.meta.hasMore,
      loadingMore: false,
      lastAdded: { id: this.appendCount, from: this.state.items.length, count: added.length },
    });
  }

  /** The account is being closed: cancel everything. */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.generation += 1;
    this.abort?.abort();
    this.abort = null;
    this.listeners.clear();
  }

  // ---------------------------------------------------------------------------

  private usesSeed(filters: RecipeFilters): boolean {
    return toPublicRecipesQuery(filters, { page: 1, pageSize: 1, seed: 's' }).seed !== undefined;
  }

  /** Asks the first page for the current filters, replacing whatever was shown. */
  private async ask(): Promise<void> {
    this.clearTimer();
    this.generation += 1;
    const generation = this.generation;
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;

    const filters = this.state.filters;
    const seed = localDateKey(this.now());
    this.asked = { filters, seed };
    this.page = 0;
    const query = toPublicRecipesQuery(filters, {
      page: 1,
      pageSize: PUBLIC_RECIPES_PAGE_SIZE,
      seed,
    });
    const initial = query.seed !== undefined;

    this.set({
      status: 'loading',
      items: [],
      total: 0,
      hasMore: false,
      error: null,
      loadingMore: false,
      loadMoreError: null,
      lastAdded: null,
    });

    let answer: PublicRecipesPage | null = null;
    if (initial) {
      answer = await this.storedSelection(seed);
      if (generation !== this.generation) return;
    }
    if (!answer) {
      try {
        answer = await this.options.api.search(query, abort.signal);
      } catch (error) {
        if (generation !== this.generation || abort.signal.aborted) return;
        this.set({ status: 'error', error: toRemoteError(error) });
        return;
      }
      if (generation !== this.generation) return;
      if (initial && answer.data.length > 0) {
        void this.storeSelection({ date: seed, page: answer });
      }
    }

    this.page = 1;
    this.set({
      status: 'ready',
      items: answer.data,
      total: answer.meta.total,
      hasMore: answer.meta.hasMore,
    });
  }

  private async storedSelection(date: string): Promise<PublicRecipesPage | null> {
    try {
      const row = await this.options.store.get<MetaRow<DailySearchSelection>>(
        'meta',
        META_KEYS.dailySearch,
      );
      if (row?.value?.date !== date) return null;
      const parsed = publicRecipesPageSchema.safeParse(row.value.page);
      // An empty selection is not worth keeping: recipes may be published later today.
      return parsed.success && parsed.data.data.length > 0 ? parsed.data : null;
    } catch {
      return null;
    }
  }

  private async storeSelection(selection: DailySearchSelection): Promise<void> {
    try {
      await this.options.store.put<MetaRow<DailySearchSelection>>('meta', {
        key: META_KEYS.dailySearch,
        value: selection,
      });
    } catch {
      // Only a cache: the next visit asks the server again.
    }
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private set(patch: Partial<PublicSearchState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
