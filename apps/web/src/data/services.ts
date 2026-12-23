import { getPlatform } from '@/platform';
import { createAuthApi, type AuthApi } from './api/auth-api';
import { ApiClient } from './api/client';
import { SharedRecipesApi } from './api/shared-recipes-api';
import { DexieLocalStore, deleteLocalDatabase } from './local/dexie-store';
import { SessionManager } from './session/session-manager';

export interface AppServices {
  api: ApiClient;
  auth: AuthApi;
  session: SessionManager;
  /** Recipes shared by link: readable without a session. */
  sharedRecipes: SharedRecipesApi;
}

const DEFAULT_API_URL = 'http://localhost:1337/api';

let services: AppServices | null = null;

/** Composition root of the data layer: one instance per page load. */
export function getServices(): AppServices {
  if (services) return services;
  const platform = getPlatform();

  // Assigned right below; the client only calls it while the app is in use.
  let session: SessionManager | null = null;
  const api = new ApiClient({
    baseUrl: process.env.NEXT_PUBLIC_API_URL || DEFAULT_API_URL,
    refreshTokens: platform.refreshTokens,
    runExclusive: platform.runExclusive,
    onSessionExpired: () => session?.handleSessionExpired(),
    onReachability: platform.network.reportReachability,
  });
  const auth = createAuthApi(api);
  session = new SessionManager({
    api,
    auth,
    platform,
    openStore: (userId) => DexieLocalStore.forUser(userId),
    deleteStore: deleteLocalDatabase,
  });

  services = { api, auth, session, sharedRecipes: new SharedRecipesApi(api) };
  return services;
}
