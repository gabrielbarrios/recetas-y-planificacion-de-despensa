import { createWebLifecycle, type AppLifecycle } from './lifecycle';
import { createWebLocks, type RunExclusive } from './locks';
import { createWebNetworkStatus, type NetworkStatus } from './network';
import {
  createWebPendingSignOutStorage,
  createWebRefreshTokenStorage,
  createWebSessionDescriptorStorage,
  type PendingSignOutStorage,
  type RefreshTokenStorage,
  type SessionDescriptorStorage,
} from './session-storage';

export interface Platform {
  network: NetworkStatus;
  lifecycle: AppLifecycle;
  runExclusive: RunExclusive;
  refreshTokens: RefreshTokenStorage;
  sessionDescriptors: SessionDescriptorStorage;
  pendingSignOut: PendingSignOutStorage;
}

let instance: Platform | null = null;

/**
 * Platform services for the current runtime. Today only the web
 * implementations exist; the Android ones (secure storage, native network
 * events) plug in here in Phase 6 without touching the callers.
 */
export function getPlatform(): Platform {
  instance ??= {
    network: createWebNetworkStatus(),
    lifecycle: createWebLifecycle(),
    runExclusive: createWebLocks(),
    refreshTokens: createWebRefreshTokenStorage(),
    sessionDescriptors: createWebSessionDescriptorStorage(),
    pendingSignOut: createWebPendingSignOutStorage(),
  };
  return instance;
}

export type { AppLifecycle } from './lifecycle';
export type { RunExclusive } from './locks';
export { createInMemoryLocks } from './locks';
export type { NetworkSnapshot, NetworkStatus } from './network';
export { requestPersistentStorage } from './persistence';
export { getRuntimePlatform, isNativeApp } from './runtime';
export { registerServiceWorker, shouldRegisterServiceWorker } from './service-worker';
export type { AppUpdate, ServiceWorkerHandle } from './service-worker';
export type {
  RefreshTokenStorage,
  SessionDescriptor,
  SessionDescriptorStorage,
} from './session-storage';
export {
  ImageProcessingError,
  canTakePhoto,
  checkImageFile,
  fitWithin,
  prepareRecipeImage,
  type ImageProblem,
  type PreparedImage,
} from './image';
