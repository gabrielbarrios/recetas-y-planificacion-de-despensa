// @vitest-environment node
import { EMPTY_RECIPE_FILTERS, MemoryLocalStore, type RecipeFilters } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorResponse, type RecordedCall } from '@/test/fake-server';
import { createTestWorkspace, draft, type TestWorkspace } from '@/test/harness';
import type { PublicRecipeSearch } from './public-recipe-search';

const DEBOUNCE = 400;
const named = (name: string): RecipeFilters => ({ ...EMPTY_RECIPE_FILTERS, name });

describe('PublicRecipeSearch', () => {
  let ws: TestWorkspace;
  let search: PublicRecipeSearch;
  let today: Date;

  const requests = () => ws.server.callsTo('GET', '/recipes/public');
  const queryOf = (call: RecordedCall | undefined) =>
    Object.fromEntries(call?.query.entries() ?? []);
  const names = () => search.getState().items.map((item) => item.name);
  /** Resolves when the search settles in `status`. */
  const until = (status: 'ready' | 'error') =>
    vi.waitFor(() => expect(search.getState().status).toBe(status));
  const publish = (count: number, prefix = 'Receta') => {
    for (let index = 1; index <= count; index += 1) {
      ws.server.publishForeign({ name: `${prefix} ${String(index).padStart(2, '0')}` });
    }
  };

  beforeEach(() => {
    today = new Date(2026, 11, 10, 9, 30);
    ws = createTestWorkspace({
      store: new MemoryLocalStore(),
      now: () => today,
      searchDebounceMs: DEBOUNCE,
    });
    search = ws.publicSearch;
  });

  afterEach(async () => {
    vi.useRealTimers();
    search.dispose();
    await ws.store.destroy();
  });

  describe('initial selection', () => {
    it('asks the first page of 18 with the local date as seed and no filters', async () => {
      publish(40);

      search.start();
      expect(search.getState().status).toBe('loading');
      await until('ready');

      expect(requests()).toHaveLength(1);
      expect(queryOf(requests()[0])).toEqual({ seed: '2026-12-10', page: '1', pageSize: '18' });
      expect(search.getState()).toMatchObject({ total: 40, hasMore: true, error: null });
      expect(names()).toHaveLength(18);
    });

    it('the seed is the day in the device time zone, also late at night', async () => {
      today = new Date(2026, 11, 10, 23, 59);
      publish(1);

      search.start();
      await until('ready');

      expect(requests()[0]?.query.get('seed')).toBe('2026-12-10');
    });

    it('keeps the first page of the day: a later visit paints it without asking', async () => {
      publish(20);
      search.start();
      await until('ready');
      const shown = names();
      await vi.waitFor(async () =>
        expect(await ws.store.get('meta', 'search.dailySelection')).toBeDefined(),
      );
      // Published later the same day: the selection must not change.
      ws.server.publishForeign({ name: 'Recién publicada' });

      const later = createTestWorkspace({ server: ws.server, store: ws.store, now: () => today });
      later.publicSearch.start();
      await vi.waitFor(() => expect(later.publicSearch.getState().status).toBe('ready'));

      expect(requests()).toHaveLength(1);
      expect(later.publicSearch.getState().items.map((item) => item.name)).toEqual(shown);
      later.publicSearch.dispose();
    });

    it('asks again on a new day, with the new seed', async () => {
      publish(3);
      search.start();
      await until('ready');

      today = new Date(2026, 11, 11, 7, 0);
      search.start();
      await vi.waitFor(() => expect(requests()).toHaveLength(2));
      await until('ready');

      expect(requests()[1]?.query.get('seed')).toBe('2026-12-11');
    });

    it('coming back to the section the same day asks nothing', async () => {
      publish(3);
      search.start();
      await until('ready');

      search.pause();
      search.start();

      expect(search.getState().status).toBe('ready');
      expect(requests()).toHaveLength(1);
    });

    it('an empty selection is not kept', async () => {
      search.start();
      await until('ready');
      expect(search.getState()).toMatchObject({ items: [], total: 0, hasMore: false });

      expect(await ws.store.get('meta', 'search.dailySelection')).toBeUndefined();
    });
  });

  describe('filters', () => {
    it('sends each filter as its query parameter, at once and without seed', async () => {
      publish(3);
      await ws.catalog.seed();
      search.start();
      await until('ready');

      search.setFilters({
        ...EMPTY_RECIPE_FILTERS,
        mealTypes: ['comida', 'cena'],
        servingsMin: 2,
        servingsMax: 6,
        durationMax: 45,
        difficulties: ['easy'],
        costs: ['low', 'medium'],
      });
      expect(search.getState()).toMatchObject({ status: 'loading', items: [] });
      await until('ready');

      expect(queryOf(requests()[1])).toEqual({
        mealTypes: 'comida,cena',
        servingsMin: '2',
        servingsMax: '6',
        durationMax: '45',
        difficulty: 'easy',
        cost: 'low,medium',
        page: '1',
        pageSize: '18',
      });
      expect(names()).toHaveLength(3);
    });

    it('finds by name ignoring accents, among everybody, marking own recipes', async () => {
      await ws.catalog.seed();
      ws.server.publishForeign({ name: 'Pozole rojo' });
      ws.server.publishForeign({ name: 'Tinga' });
      await ws.recipes.save(draft({ name: 'Pozolé verde', visibility: 'public' }));
      await ws.recipes.save(draft({ name: 'Pozole secreto', visibility: 'private' }));
      await ws.engine.runCycle();
      search.start();
      await until('ready');

      search.setFilters(named('pozole'));
      search.submit();
      await until('ready');

      expect(search.getState().items.map((item) => [item.name, item.isOwner])).toEqual([
        ['Pozole rojo', false],
        ['Pozolé verde', true],
      ]);
    });

    it('clearing the filters goes back to the selection of the day', async () => {
      publish(2);
      search.start();
      await until('ready');
      search.setFilters({ ...EMPTY_RECIPE_FILTERS, costs: ['high'] });
      await until('ready');
      expect(names()).toEqual([]);

      search.setFilters(EMPTY_RECIPE_FILTERS);
      await until('ready');

      expect(names()).toHaveLength(2);
    });
  });

  describe('typing a name', () => {
    beforeEach(async () => {
      publish(2, 'Mole');
      search.start();
      await until('ready');
      vi.useFakeTimers();
    });

    it('waits 400 ms after the last key and sends one request', async () => {
      search.setFilters(named('m'));
      await vi.advanceTimersByTimeAsync(DEBOUNCE - 1);
      search.setFilters(named('mo'));
      await vi.advanceTimersByTimeAsync(DEBOUNCE - 1);
      search.setFilters(named('mol'));
      // What is on screen stays while the user types.
      expect(search.getState()).toMatchObject({ status: 'ready', filters: named('mol') });
      expect(requests()).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      await until('ready');

      expect(requests()).toHaveLength(2);
      expect(queryOf(requests()[1])).toEqual({ q: 'mol', page: '1', pageSize: '18' });
    });

    it('Enter sends it without waiting', async () => {
      search.setFilters(named('mole'));
      search.submit();
      await until('ready');

      expect(requests()).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 2);
      expect(requests()).toHaveLength(2);
    });

    it('typing and erasing back to what is shown asks nothing', async () => {
      search.setFilters(named('x'));
      search.setFilters(named(''));
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 2);

      expect(requests()).toHaveLength(1);
      expect(search.getState().status).toBe('ready');
    });

    it('leaving the section cancels the wait; coming back asks what was typed', async () => {
      search.setFilters(named('mole'));
      search.pause();
      await vi.advanceTimersByTimeAsync(DEBOUNCE * 2);
      expect(requests()).toHaveLength(1);

      search.start();
      await until('ready');
      expect(requests()[1]?.query.get('q')).toBe('mole');
    });
  });

  describe('answers out of order', () => {
    it('never paints the answer to an older question, and cancels its request', async () => {
      ws.server.publishForeign({ name: 'Arroz rojo' });
      ws.server.publishForeign({ name: 'Birria' });
      search.start();
      await until('ready');

      const release: Array<() => void> = [];
      const signals: Array<AbortSignal | undefined> = [];
      const realFetch = ws.server.fetch;
      const slowFirst = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('q=arroz')) {
          signals.push(init?.signal ?? undefined);
          const answer = await realFetch(input, init);
          await new Promise<void>((resolve) => release.push(resolve));
          return answer;
        }
        return realFetch(input, init);
      });
      const client = ws.api as unknown as { fetchImpl: typeof fetch };
      client.fetchImpl = slowFirst as typeof fetch;

      search.setFilters(named('arroz'));
      search.submit();
      await vi.waitFor(() => expect(release).toHaveLength(1));
      search.setFilters(named('birria'));
      search.submit();
      await until('ready');
      expect(names()).toEqual(['Birria']);
      expect(signals[0]?.aborted).toBe(true);

      // The slow answer for "arroz" finally arrives.
      release[0]?.();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(names()).toEqual(['Birria']);
      expect(search.getState()).toMatchObject({ status: 'ready', filters: named('birria') });
    });

    it('a page asked before the filters changed is not appended to the new results', async () => {
      publish(30);
      ws.server.publishForeign({ name: 'Zacahuil' });
      search.start();
      await until('ready');

      let release: (() => void) | undefined;
      ws.server.intercept(async (call, proceed) => {
        if (call.query.get('page') === '2') {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return proceed();
      });
      const more = search.loadMore();
      await vi.waitFor(() => expect(release).toBeDefined());
      search.setFilters(named('zacahuil'));
      search.submit();
      await until('ready');
      release?.();
      await more;

      expect(names()).toEqual(['Zacahuil']);
      expect(search.getState()).toMatchObject({ loadingMore: false, lastAdded: null });
    });
  });

  describe('load more', () => {
    it('appends pages of 18 with the same seed until there are no more', async () => {
      publish(40);
      search.start();
      await until('ready');
      const first = names();

      await search.loadMore();

      expect(queryOf(requests()[1])).toEqual({ seed: '2026-12-10', page: '2', pageSize: '18' });
      expect(names()).toHaveLength(36);
      expect(names().slice(0, 18)).toEqual(first);
      expect(new Set(names()).size).toBe(36);
      expect(search.getState()).toMatchObject({
        hasMore: true,
        loadingMore: false,
        lastAdded: { from: 18, count: 18 },
      });

      await search.loadMore();

      expect(requests()[2]?.query.get('page')).toBe('3');
      expect(names()).toHaveLength(40);
      expect(search.getState()).toMatchObject({
        hasMore: false,
        lastAdded: { from: 36, count: 4 },
      });

      await search.loadMore();
      expect(requests()).toHaveLength(3);
    });

    it('keeps the seed of the first page when midnight passes in between', async () => {
      publish(20);
      search.start();
      await until('ready');
      today = new Date(2026, 11, 11, 0, 1);

      await search.loadMore();

      expect(requests()[1]?.query.get('seed')).toBe('2026-12-10');
    });

    it('a second press while a page is on its way asks nothing', async () => {
      publish(40);
      search.start();
      await until('ready');

      const first = search.loadMore();
      expect(search.getState().loadingMore).toBe(true);
      await search.loadMore();
      await first;

      expect(requests()).toHaveLength(2);
      expect(names()).toHaveLength(36);
    });

    it('a recipe that moved between pages is not shown twice', async () => {
      publish(20, 'Sopa');
      search.start();
      await until('ready');
      search.setFilters(named('sopa'));
      search.submit();
      await until('ready');
      // Published in between: everything shifts one place.
      ws.server.publishForeign({ name: 'Sopa 00' });

      await search.loadMore();

      expect(new Set(names()).size).toBe(names().length);
      expect(search.getState().lastAdded).toMatchObject({ from: 18, count: 2 });
      expect(search.getState().total).toBe(21);
    });

    it('when it fails the results stay, and retry asks the same page', async () => {
      publish(30);
      search.start();
      await until('ready');
      ws.server.intercept(() => errorResponse(500, 'INTERNAL_ERROR', 'Error'));

      await search.loadMore();

      expect(search.getState()).toMatchObject({
        status: 'ready',
        loadingMore: false,
        loadMoreError: { kind: 'server' },
      });
      expect(names()).toHaveLength(18);

      ws.server.intercept(null);
      search.retry();
      await vi.waitFor(() => expect(names()).toHaveLength(30));
      expect(requests().at(-1)?.query.get('page')).toBe('2');
      expect(search.getState().loadMoreError).toBeNull();
    });
  });

  describe('errors', () => {
    it('429: says how long to wait, and retry asks again', async () => {
      publish(2);
      ws.server.intercept(() =>
        errorResponse(429, 'RATE_LIMITED', 'Demasiadas peticiones.', undefined, {
          'Retry-After': '42',
        }),
      );

      search.start();
      await until('error');

      expect(search.getState()).toMatchObject({
        items: [],
        error: { kind: 'rate-limited', retryAfterSeconds: 42 },
      });

      ws.server.intercept(null);
      search.retry();
      await until('ready');
      expect(names()).toHaveLength(2);
    });

    it('no answer from the server is a network error; the section asks again on return', async () => {
      publish(2);
      ws.server.intercept(() => {
        throw new TypeError('Failed to fetch');
      });
      search.start();
      await until('error');
      expect(search.getState().error).toEqual({ kind: 'network', retryAfterSeconds: null });

      ws.server.intercept(null);
      search.pause();
      search.start();
      await until('ready');
      expect(names()).toHaveLength(2);
    });

    it('an answer that is not what the contract says is an error, not a blank list', async () => {
      ws.server.intercept(
        () => new Response(JSON.stringify({ data: [{ uid: 'x' }], meta: {} }), { status: 200 }),
      );

      search.start();
      await until('error');

      expect(search.getState().error?.kind).toBe('server');
    });
  });

  it('tells its listeners about every change and stops after dispose', async () => {
    publish(1);
    const listener = vi.fn();
    search.subscribe(listener);

    search.start();
    await until('ready');
    const calls = listener.mock.calls.length;
    expect(calls).toBeGreaterThanOrEqual(2);

    search.dispose();
    search.setFilters(named('x'));
    expect(listener.mock.calls.length).toBe(calls);
  });
});
