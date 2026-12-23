import {
  META_KEYS,
  SyncEngine,
  type LocalStore,
  type MetaRow,
  type SyncStatus as ServerSyncStatus,
} from '@despensa/shared';
import type {
  ApiItem,
  AuthResponse,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  SessionUser,
} from '@despensa/types';
import type { Platform } from '@/platform';
import type { AuthApi } from '../api/auth-api';
import type { ApiClient } from '../api/client';
import { isApiError, isNetworkError } from '../api/errors';
import { PublicRecipesApi } from '../api/public-recipes-api';
import { SharedListsApi } from '../api/shared-lists-api';
import { SharedRecipesApi } from '../api/shared-recipes-api';
import { CatalogService } from '../catalog/catalog-service';
import { ThumbnailCache } from '../images/thumbnail-cache';
import { purgeLegacySavedRecipes } from '../local/legacy-saved-recipes';
import { RecipeCopies } from '../recipes/recipe-copies';
import { RecipeSharing } from '../recipes/recipe-sharing';
import { IngredientsRepository } from '../repositories/ingredients-repository';
import { PlanDraftsRepository } from '../repositories/plan-drafts-repository';
import { PlansRepository } from '../repositories/plans-repository';
import { ShoppingListsRepository } from '../repositories/shopping-lists-repository';
import { RecipesRepository } from '../repositories/recipes-repository';
import { StoresRepository } from '../repositories/stores-repository';
import { UnitsRepository } from '../repositories/units-repository';
import { PublicRecipeSearch } from '../search/public-recipe-search';
import { ListSharing } from '../shopping/list-sharing';
import { ConflictResolver } from '../sync/conflicts';
import { createHttpSyncTransport } from '../sync/http-transport';
import { SyncController } from '../sync/sync-controller';

/** Everything that exists only while an account is open on this device. */
export interface Workspace {
  user: SessionUser;
  store: LocalStore;
  sync: SyncController;
  /** Conflicts with other devices waiting for the user, and how each is settled. */
  conflicts: ConflictResolver;
  /** Pictures of the user's recipes kept for offline use. */
  thumbnails: ThumbnailCache;
  stores: StoresRepository;
  ingredients: IngredientsRepository;
  units: UnitsRepository;
  recipes: RecipesRepository;
  /** Accepted pantry plans. */
  plans: PlansRepository;
  /** Shopping list of each plan. */
  shoppingLists: ShoppingListsRepository;
  /** The plan being put together in "Nuevo plan"; local only. */
  planDrafts: PlanDraftsRepository;
  /** "Guardar receta": copies of other people's public recipes, made by the server. */
  recipeCopies: RecipeCopies;
  /** Creating and revoking the link of a shopping list. */
  listSharing: ListSharing;
  /** Creating and revoking the link of a recipe. */
  recipeSharing: RecipeSharing;
  /** Lists other people shared with the user, read from the server (online only). */
  sharedLists: SharedListsApi;
  /** Remote reads of public recipes (Buscar and the detail of a recipe of somebody else). */
  publicRecipes: PublicRecipesApi;
  /** State of the Buscar section; lives as long as the account is open. */
  publicSearch: PublicRecipeSearch;
  catalog: CatalogService;
}

export interface DownloadProgress {
  /** Items downloaded so far. */
  applied: number;
  /** 0–1 when the server told how much there is; null when unknown. */
  fraction: number | null;
}

export type SessionState =
  /** Deciding whether there is a session (first paint). */
  | { status: 'loading' }
  /** Nobody is signed in. `expired`: the server ended the session of `user`; local data is kept. */
  | { status: 'guest'; notice: null; signedOut?: boolean }
  | { status: 'guest'; notice: 'expired'; user: SessionUser }
  /** Signed in; downloading the account's data before entering (OFFLINE_STRATEGY §5). */
  | {
      status: 'preparing';
      user: SessionUser;
      progress: DownloadProgress;
      error: 'network' | 'server' | null;
    }
  | { status: 'ready'; workspace: Workspace };

export type SignInResult =
  | { kind: 'signed-in' }
  /** Another account left unsent changes on this device; continuing deletes them. */
  | { kind: 'account-conflict'; previousUser: SessionUser; pending: number };

export interface SessionManagerOptions {
  api: ApiClient;
  auth: AuthApi;
  platform: Platform;
  /** Opens (creating if needed) the local database of an account. */
  openStore: (userId: number) => LocalStore;
  /** Deletes the local database of an account without opening it. */
  deleteStore: (userId: number) => Promise<void>;
}

/**
 * Owns the session lifecycle: bootstrap, sign-in, initial download, expiry and
 * sign-out, including the isolation rules between accounts (OFFLINE_STRATEGY §9).
 * Framework-free; React reads it through `subscribe` / `getState`.
 */
export class SessionManager {
  private state: SessionState = { status: 'loading' };
  private readonly listeners = new Set<() => void>();
  private bootstrapping: Promise<void> | null = null;
  private workspace: Workspace | null = null;
  /** Sign-in waiting for the user's decision about another account's data. */
  private heldSignIn: { auth: AuthResponse; previousUser: SessionUser } | null = null;
  private unsubscribeDescriptors: (() => void) | null = null;

  constructor(private readonly options: SessionManagerOptions) {}

  getState = (): SessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // ---------------------------------------------------------------------------
  // Bootstrap
  // ---------------------------------------------------------------------------

  /** Decides the initial state. Safe to call more than once. */
  bootstrap(): Promise<void> {
    this.bootstrapping ??= this.runBootstrap();
    return this.bootstrapping;
  }

  private async runBootstrap(): Promise<void> {
    const { platform, api } = this.options;
    this.unsubscribeDescriptors ??= platform.sessionDescriptors.subscribe(() =>
      this.handleExternalChange(),
    );

    const descriptor = platform.sessionDescriptors.load();
    if (!descriptor) {
      this.setState({ status: 'guest', notice: null });
      void this.finishPendingSignOut();
      return;
    }
    if (descriptor.state === 'expired') {
      return this.setState({ status: 'guest', notice: 'expired', user: descriptor.user });
    }

    try {
      await api.refreshSession();
    } catch (error) {
      if (
        isNetworkError(error) ||
        (isApiError(error) && (error.status >= 500 || error.status === 429))
      ) {
        // Offline or server down: open the app on local data; tokens are only
        // needed to sync (ARCHITECTURE D-08).
        return this.enter(descriptor.user, { online: false });
      }
      // The refresh token was rejected: ask to sign in again, keep the local database.
      return this.expire(descriptor.user);
    }
    return this.enter(descriptor.user, { online: true });
  }

  // ---------------------------------------------------------------------------
  // Sign-in
  // ---------------------------------------------------------------------------

  async signIn(input: LoginInput): Promise<SignInResult> {
    return this.establish(await this.options.auth.login(input));
  }

  async register(input: RegisterInput): Promise<SignInResult> {
    return this.establish(await this.options.auth.register(input));
  }

  async resetPassword(input: ResetPasswordInput): Promise<SignInResult> {
    return this.establish(await this.options.auth.resetPassword(input));
  }

  /** The user accepted losing the other account's unsent changes. */
  async confirmAccountSwitch(): Promise<void> {
    const held = this.heldSignIn;
    if (!held) return;
    this.heldSignIn = null;
    await this.options.deleteStore(held.previousUser.id);
    await this.enter(held.auth.user, { online: true, signedIn: true });
  }

  /** The user backed out: end the session that was just created, keep the other account's data. */
  async cancelAccountSwitch(): Promise<void> {
    if (!this.heldSignIn) return;
    this.heldSignIn = null;
    try {
      await this.options.auth.logout();
    } catch {
      // Best effort: the access token is dropped below either way.
    }
    this.options.api.setAccessToken(null);
    await this.options.platform.refreshTokens.clear();
  }

  private async establish(auth: AuthResponse): Promise<SignInResult> {
    const { api, platform, deleteStore } = this.options;
    // The new session replaced the refresh cookie of the one left to revoke.
    platform.pendingSignOut?.clear();
    api.setAccessToken(auth.jwt);
    if (auth.refreshToken) await platform.refreshTokens.save(auth.refreshToken);

    const previous = platform.sessionDescriptors.load();
    if (previous && previous.user.id !== auth.user.id) {
      const pending = await this.countUnsent(previous.user.id);
      if (pending > 0) {
        this.heldSignIn = { auth, previousUser: previous.user };
        return { kind: 'account-conflict', previousUser: previous.user, pending };
      }
      // Nothing to lose: a session never leaves another account's data behind.
      await deleteStore(previous.user.id);
    }

    await this.enter(auth.user, { online: true, signedIn: true });
    return { kind: 'signed-in' };
  }

  private async countUnsent(userId: number): Promise<number> {
    const store = this.options.openStore(userId);
    try {
      return await store.count('outbox');
    } catch {
      return 0;
    } finally {
      await store.close();
    }
  }

  // ---------------------------------------------------------------------------
  // Entering the app
  // ---------------------------------------------------------------------------

  private async enter(
    user: SessionUser,
    { online, signedIn = false }: { online: boolean; signedIn?: boolean },
  ): Promise<void> {
    const { platform, api, openStore } = this.options;
    platform.sessionDescriptors.save({ user, state: 'active' });

    const store = openStore(user.id);
    // Assigned right below; the engine only calls it during a cycle.
    let shoppingLists: ShoppingListsRepository | null = null;
    const engine = new SyncEngine(store, createHttpSyncTransport(api), {
      // A shopping list is derived from its plan: a version conflict is
      // settled by computing it again, never by asking the user.
      resolveConflict: async (op, current) =>
        (await shoppingLists?.resolveConflict(op, current)) ?? false,
    });
    const catalog = new CatalogService({ store, api });
    const publicRecipes = new PublicRecipesApi(api);
    const thumbnails = new ThumbnailCache({ store });
    const sync = new SyncController({
      store,
      engine,
      network: platform.network,
      lifecycle: platform.lifecycle,
      runExclusive: platform.runExclusive,
      lockName: `despensa-sync-${user.id}`,
      afterCycle: () => {
        // Covers the app that was opened offline and the 15-day refresh.
        void catalog.refreshQuietly();
        // The pictures of everything the device now lists, for offline use;
        // what is no longer needed is cleaned up in the same pass.
        // Best effort: tried again after the next cycle.
        void thumbnails.refresh().catch(() => undefined);
      },
    });
    const shared = { store, onLocalChange: sync.notifyLocalChange };
    const publicSearch = new PublicRecipeSearch({ api: publicRecipes, store });
    const stores = new StoresRepository(shared);
    const ingredients = new IngredientsRepository(shared);
    const units = new UnitsRepository(shared);
    const recipes = new RecipesRepository({
      ...shared,
      ingredients,
      units,
      stores,
      username: user.username,
    });
    shoppingLists = new ShoppingListsRepository({
      ...shared,
      catalog: { ingredients, units, stores },
      username: user.username,
    });
    const plans = new PlansRepository({ ...shared, shoppingLists });
    // Never rejects: the outcome is left to the sync indicator.
    const requestSync = () => void sync.requestSync();
    const sharedRecipes = new SharedRecipesApi(api);
    const recipeCopies = new RecipeCopies({
      api: publicRecipes,
      shared: sharedRecipes,
      recipes,
      requestSync,
    });
    const recipeSharing = new RecipeSharing({ api: sharedRecipes, recipes, requestSync });
    const sharedLists = new SharedListsApi(api);
    const listSharing = new ListSharing({
      api: sharedLists,
      shoppingLists,
      requestSync,
    });
    const planDrafts = new PlanDraftsRepository({ store });
    const conflicts = new ConflictResolver({
      store,
      engine,
      recipes,
      plans,
      shoppingLists,
      onLocalChange: sync.notifyLocalChange,
    });
    const workspace: Workspace = {
      user,
      store,
      sync,
      conflicts,
      thumbnails,
      stores,
      ingredients,
      units,
      recipes,
      plans,
      shoppingLists,
      planDrafts,
      recipeCopies,
      listSharing,
      recipeSharing,
      sharedLists,
      publicRecipes,
      publicSearch,
      catalog,
    };
    this.workspace = workspace;

    // Saved recipes of the old model leave the device before anything reads it.
    await purgeLegacySavedRecipes(store);
    if (this.workspace !== workspace) return;
    // The bundled catalog first: recipes can be written before any answer
    // from the server. Signing in always asks for the current one.
    await catalog.seed();
    if (this.workspace !== workspace) return;
    if (online && signedIn) void catalog.refreshQuietly({ force: true });

    const downloaded = await store.get<MetaRow<boolean>>('meta', META_KEYS.initialSyncDone);
    if (downloaded?.value === true) {
      this.open();
      return;
    }
    if (!online) {
      // Signed in before but the first download never finished and there is no
      // network: show the download screen with its retry.
      this.setState({
        status: 'preparing',
        user,
        progress: { applied: 0, fraction: null },
        error: 'network',
      });
      return;
    }
    await this.download();
  }

  /** Initial download with visible progress. Also the retry of a failed one. */
  async download(): Promise<void> {
    const workspace = this.workspace;
    if (!workspace || this.state.status === 'ready') return;
    const { user, sync } = workspace;

    let progress: DownloadProgress = { applied: 0, fraction: null };
    this.setState({ status: 'preparing', user, progress, error: null });

    const total = await this.fetchFeedSize();
    const result = await sync.requestSync(({ applied, cursor }) => {
      progress = {
        applied,
        fraction: total !== null && total > 0 ? Math.min(1, cursor / total) : null,
      };
      if (this.workspace === workspace && this.state.status === 'preparing') {
        this.setState({ status: 'preparing', user, progress, error: null });
      }
    });

    if (this.workspace !== workspace) return; // signed out or expired meanwhile
    if (result.outcome === 'completed') {
      this.open();
    } else if (result.reason !== 'auth') {
      this.setState({
        status: 'preparing',
        user,
        progress,
        error: result.reason === 'network' ? 'network' : 'server',
      });
    }
  }

  /** Size of the change feed, to show a determinate progress bar. Optional. */
  private async fetchFeedSize(): Promise<number | null> {
    try {
      const response = await this.options.api.request<ApiItem<ServerSyncStatus>>(
        'GET',
        '/sync/status',
      );
      const lastSeq = response?.data?.lastSeq;
      return typeof lastSeq === 'number' ? lastSeq : null;
    } catch {
      return null;
    }
  }

  private open(): void {
    if (!this.workspace) return;
    this.setState({ status: 'ready', workspace: this.workspace });
    this.workspace.sync.start();
  }

  // ---------------------------------------------------------------------------
  // Leaving
  // ---------------------------------------------------------------------------

  /**
   * First half of signing out (OFFLINE_STRATEGY §9): tries to send what is
   * queued and reports how many changes would be lost. Also what "Sincronizar
   * primero" runs from the warning: the answer is 0 once everything was sent.
   * Changes the server refused and conflicts count: they are only on this device.
   */
  async countChangesAtRisk(): Promise<number> {
    const workspace = this.workspace;
    if (!workspace) return 0;
    if ((await workspace.store.count('outbox')) === 0) return 0;
    await workspace.sync.requestSync();
    return workspace.store.count('outbox');
  }

  /** Ends the session and deletes this account's data from the device. */
  async signOut(): Promise<void> {
    const { auth, api, platform, deleteStore } = this.options;
    const workspace = this.workspace;
    const user =
      workspace?.user ??
      (this.state.status === 'guest' && this.state.notice ? this.state.user : null);

    this.heldSignIn = null;
    let revoked: boolean;
    try {
      // Without an access token (app opened offline) get one first: the
      // server session must end even if this device never synced today.
      if (!api.hasAccessToken()) await api.refreshSession();
      await auth.logout();
      revoked = true;
    } catch (error) {
      // A rejected token means the session is already over on the server.
      revoked =
        isApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429;
    }
    // Unreachable server: the local side is cleaned now and the server session
    // is revoked on the next start with a connection.
    if (revoked) platform.pendingSignOut?.clear();
    else platform.pendingSignOut?.set();
    await this.closeWorkspace();
    if (workspace) await workspace.store.destroy();
    else if (user) await deleteStore(user.id);

    api.setAccessToken(null);
    await platform.refreshTokens.clear();
    platform.sessionDescriptors.clear();
    this.setState({ status: 'guest', notice: null, signedOut: true });
  }

  /**
   * Revokes on the server a session the user closed while offline. The
   * refresh cookie is httpOnly, so the only way to end it is to use it once.
   */
  async finishPendingSignOut(): Promise<void> {
    const { api, auth, platform } = this.options;
    if (!platform.pendingSignOut?.isSet() || this.state.status !== 'guest') return;
    try {
      await api.refreshSession();
      await auth.logout();
    } catch (error) {
      const settled =
        isApiError(error) && error.status >= 400 && error.status < 500 && error.status !== 429;
      if (!settled) return; // still unreachable: try again on the next start
    } finally {
      if (this.state.status === 'guest') api.setAccessToken(null);
    }
    platform.pendingSignOut.clear();
  }

  /** The server revoked the session: stop syncing, keep the local database. */
  handleSessionExpired = (): void => {
    const user = this.workspace?.user;
    if (!user) return;
    void this.expire(user);
  };

  private async expire(user: SessionUser): Promise<void> {
    const { api, platform } = this.options;
    api.setAccessToken(null);
    platform.sessionDescriptors.save({ user, state: 'expired' });
    const workspace = this.workspace;
    await this.closeWorkspace();
    await workspace?.store.close();
    this.setState({ status: 'guest', notice: 'expired', user });
  }

  private async closeWorkspace(): Promise<void> {
    const workspace = this.workspace;
    this.workspace = null;
    if (!workspace) return;
    workspace.sync.stop();
    workspace.thumbnails.stop();
    workspace.publicSearch.dispose();
    await workspace.sync.idle();
  }

  /** Another tab signed out, expired or switched account. */
  private handleExternalChange(): void {
    const descriptor = this.options.platform.sessionDescriptors.load();
    const current = this.workspace?.user;
    if (!current) {
      // Guest tab: reflect a sign-in or sign-out made elsewhere on next load.
      if (this.state.status === 'guest' && !this.heldSignIn) {
        this.bootstrapping = null;
        void this.bootstrap();
      }
      return;
    }
    if (descriptor && descriptor.user.id === current.id && descriptor.state === 'active') return;

    // The other tab already took care of the server session and the database.
    void (async () => {
      const workspace = this.workspace;
      this.options.api.setAccessToken(null);
      await this.closeWorkspace();
      await workspace?.store.close();
      this.bootstrapping = null;
      await this.bootstrap();
    })();
  }

  private setState(next: SessionState): void {
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}
