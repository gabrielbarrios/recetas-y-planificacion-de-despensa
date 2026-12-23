import { MemoryLocalStore } from '@despensa/shared';
import { vi } from 'vitest';
import type { Workspace } from '@/data';
import { ThumbnailCache } from '@/data/images/thumbnail-cache';
import { ConflictResolver } from '@/data/sync/conflicts';
import { createTestWorkspace, type TestWorkspace } from './harness';

/**
 * State shared with the module mocks of a screen test: the mocks read it on
 * every render, the test replaces it before each case.
 */
export interface UiTestState {
  ws: TestWorkspace | null;
  workspace: Workspace | null;
  network: { connected: boolean; serverReachable: boolean };
  router: { push: ReturnType<typeof vi.fn>; replace: ReturnType<typeof vi.fn> };
  search: URLSearchParams;
}

export function createUiState(): UiTestState {
  return {
    ws: null,
    workspace: null,
    network: { connected: true, serverReachable: true },
    router: { push: vi.fn(), replace: vi.fn() },
    search: new URLSearchParams(),
  };
}

/** A seeded account over the in-memory store, shaped like the session's workspace. */
export async function openUiWorkspace(state: UiTestState): Promise<TestWorkspace> {
  const ws = createTestWorkspace({ store: new MemoryLocalStore(), searchDebounceMs: 20 });
  await ws.catalog.seed();
  state.ws = ws;
  state.workspace = {
    user: { id: 1, username: 'tester', email: 'tester@example.mx' },
    store: ws.store,
    sync: {
      discard: vi.fn(),
      requestSync: vi.fn(),
      retryFailed: vi.fn(),
      retry: vi.fn(),
    } as never,
    conflicts: new ConflictResolver({
      store: ws.store,
      engine: ws.engine,
      recipes: ws.recipes,
      plans: ws.plans,
      shoppingLists: ws.shoppingLists,
    }),
    thumbnails: new ThumbnailCache({ store: ws.store, fetchImage: () => Promise.reject() }),
    stores: ws.stores,
    ingredients: ws.ingredients,
    units: ws.units,
    recipes: ws.recipes,
    recipeCopies: ws.recipeCopies,
    listSharing: ws.listSharing,
    recipeSharing: ws.recipeSharing,
    sharedLists: ws.sharedLists,
    plans: ws.plans,
    shoppingLists: ws.shoppingLists,
    planDrafts: ws.planDrafts,
    publicRecipes: ws.publicRecipes,
    publicSearch: ws.publicSearch,
    catalog: ws.catalog,
  };
  state.network = { connected: true, serverReachable: true };
  state.router.push.mockReset();
  state.router.replace.mockReset();
  state.search = new URLSearchParams();
  return ws;
}

/** The same object on every render, as the session keeps it. */
export function workspaceOf(state: UiTestState): Workspace {
  if (!state.workspace) throw new Error('Call openUiWorkspace() first.');
  return state.workspace;
}
