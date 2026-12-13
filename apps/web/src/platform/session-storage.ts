import { sessionUserSchema } from '@despensa/validation';
import type { SessionUser } from '@despensa/types';

/**
 * Where the refresh token lives (ARCHITECTURE D-08).
 * - Web: an httpOnly cookie set by the API. JavaScript never sees it, so there
 *   is nothing to store; requests ask for the cookie with a header.
 * - Android (Phase 6): Keystore-backed secure storage; the token travels in
 *   request and response bodies.
 */
export interface RefreshTokenStorage {
  readonly mode: 'cookie' | 'secure-storage';
  load(): Promise<string | null>;
  save(token: string): Promise<void>;
  clear(): Promise<void>;
}

export function createWebRefreshTokenStorage(): RefreshTokenStorage {
  return {
    mode: 'cookie',
    load: async () => null,
    save: async () => undefined,
    clear: async () => undefined,
  };
}

/**
 * Which account this device belongs to. It holds no token: it only lets the app
 * open the right local database without a network, and remember that a
 * database of an expired session is still on the device.
 */
export interface SessionDescriptor {
  user: SessionUser;
  /** `expired`: the server revoked the session; local data is kept until the same account signs in. */
  state: 'active' | 'expired';
}

export interface SessionDescriptorStorage {
  load(): SessionDescriptor | null;
  save(descriptor: SessionDescriptor): void;
  clear(): void;
  /** Notifies changes made by other tabs of the same browser. */
  subscribe(listener: () => void): () => void;
}

const DESCRIPTOR_KEY = 'despensa.session';
const PENDING_SIGN_OUT_KEY = 'despensa.pendingSignOut';

/**
 * Remembers that the user signed out while the server could not be reached,
 * so the server session is revoked as soon as there is a connection again.
 * It is a bare flag: no token and no identity.
 */
export interface PendingSignOutStorage {
  isSet(): boolean;
  set(): void;
  clear(): void;
}

function parseDescriptor(raw: string | null): SessionDescriptor | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const candidate = value as { user?: unknown; state?: unknown };
    const user = sessionUserSchema.safeParse(candidate.user);
    if (!user.success) return null;
    return { user: user.data, state: candidate.state === 'expired' ? 'expired' : 'active' };
  } catch {
    return null;
  }
}

export function createWebSessionDescriptorStorage(): SessionDescriptorStorage {
  const storage = (): Storage | null => {
    try {
      return typeof window === 'undefined' ? null : window.localStorage;
    } catch {
      return null; // storage blocked by the browser
    }
  };

  return {
    load: () => parseDescriptor(storage()?.getItem(DESCRIPTOR_KEY) ?? null),
    save: (descriptor) => {
      // Only public identity fields; never a token.
      const { id, username, email } = descriptor.user;
      storage()?.setItem(
        DESCRIPTOR_KEY,
        JSON.stringify({ user: { id, username, email }, state: descriptor.state }),
      );
    },
    clear: () => storage()?.removeItem(DESCRIPTOR_KEY),
    subscribe: (listener) => {
      if (typeof window === 'undefined') return () => undefined;
      const handle = (event: StorageEvent) => {
        if (event.key === DESCRIPTOR_KEY || event.key === null) listener();
      };
      window.addEventListener('storage', handle);
      return () => window.removeEventListener('storage', handle);
    },
  };
}

export function createWebPendingSignOutStorage(): PendingSignOutStorage {
  const storage = (): Storage | null => {
    try {
      return typeof window === 'undefined' ? null : window.localStorage;
    } catch {
      return null; // storage blocked by the browser
    }
  };
  return {
    isSet: () => storage()?.getItem(PENDING_SIGN_OUT_KEY) === '1',
    set: () => storage()?.setItem(PENDING_SIGN_OUT_KEY, '1'),
    clear: () => storage()?.removeItem(PENDING_SIGN_OUT_KEY),
  };
}
