/**
 * Sync protocol shared by the client engine and the server
 * (docs/OFFLINE_STRATEGY.md, docs/API_SPECIFICATION.md §8).
 */

/** Entities that travel through the change feed. Grows with each phase. */
export const SYNC_ENTITIES = [
  'store',
  'ingredient',
  'unit',
  'recipe',
  'saved-recipe',
  'pantry-plan',
  'shopping-list',
  'shopping-list-item',
] as const;

export type EntityName = (typeof SYNC_ENTITIES)[number];

/** REST collection segment for each entity: PUT /api/<path>/:uid */
export const ENTITY_PATHS: Record<EntityName, string> = {
  store: 'stores',
  ingredient: 'ingredients',
  unit: 'units',
  recipe: 'recipes',
  'saved-recipe': 'saved-recipes',
  'pantry-plan': 'pantry-plans',
  'shopping-list': 'shopping-lists',
  'shopping-list-item': 'shopping-list-items',
};

/** Fields every syncable resource carries in API responses. */
export interface SyncedResource {
  uid: string;
  version: number;
  updatedAt: string;
  deletedAt: string | null;
}

export interface SyncChange<TRecord extends SyncedResource = SyncedResource> {
  entity: EntityName;
  uid: string;
  changeSeq: number;
  version: number;
  deletedAt: string | null;
  /** Full resource, or null when the record is deleted. */
  record: TRecord | null;
}

export interface SyncChangesPage {
  changes: SyncChange[];
  nextCursor: number;
  hasMore: boolean;
}

export interface SyncStatus {
  lastSeq: number;
  catalogVersion: number;
  serverTime: string;
}

export const SYNC_CHANGES_MAX_LIMIT = 200;

/** Body of every idempotent write: PUT /api/<path>/:uid */
export interface WriteEnvelope<TData> {
  /** Server version the change was made on; 0 when creating. */
  baseVersion: number;
  data: TData;
}

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

// ---------------------------------------------------------------------------
// Client-side queue
// ---------------------------------------------------------------------------

export type OutboxOperationType = 'upsert' | 'delete' | 'image';
export type OutboxStatus = 'pending' | 'sending' | 'failed' | 'conflict';

export interface OutboxOperation {
  /** UUID; sent as Idempotency-Key. */
  opId: string;
  entity: EntityName;
  uid: string;
  type: OutboxOperationType;
  /** Server version the change was made on; 0 when the record is new. */
  baseVersion: number;
  payload: unknown;
  createdAt: string;
  attempts: number;
  status: OutboxStatus;
  /** Message of the last failure, ready to show (API messages come in Spanish). */
  lastError?: string;
  /** `error.code` of the response that rejected the operation, when there was one. */
  lastErrorCode?: string;
}

/**
 * Payload of an `image` operation (PUT or DELETE /recipes/:uid/image). The
 * bytes are not in the queue: `imageUid` points at a row of the `images` table.
 */
export type ImageOperationPayload = { action: 'put'; imageUid: string } | { action: 'delete' };

/**
 * `pending`: waiting to be uploaded and shown as the recipe's picture.
 * `uploaded`: the server has it; kept as the offline copy.
 * `superseded`: replaced by a newer choice, kept only because an upload that
 * may already have reached the server still has to be repeated with it.
 * `cached`: the reduced copy of a picture the server has, downloaded to show
 * the recipe offline (own recipes and saved ones). Can be deleted at any time.
 */
export type LocalImageStatus = 'pending' | 'uploaded' | 'superseded' | 'cached';

/** Row of the local `images` table: the photo of a recipe kept on the device. */
export interface LocalImage {
  uid: string;
  recipeUid: string;
  status: LocalImageStatus;
  /** The resized picture (a Blob on web). Opaque to the shared code. */
  blob: unknown;
  contentType: string;
  width: number;
  height: number;
  createdAt: string;
  /** `image.url` the server answered for this upload; tells a stale cached copy from the current one. */
  remoteUrl: string | null;
}

export type LocalSyncState = 'synced' | 'pending' | 'conflict';

/** Shape of a syncable record as stored on the device. */
export type LocalRecord<T> = T &
  SyncedResource & {
    syncState: LocalSyncState;
  };

export interface ConflictRecord {
  /** Same as the opId of the operation that conflicted. */
  opId: string;
  entity: EntityName;
  uid: string;
  local: unknown;
  /**
   * Current server record. When it was deleted there it still comes with its
   * `version` and a `deletedAt`; null only when the server did not say.
   */
  remote: unknown | null;
  detectedAt: string;
}

/** What the sync indicator shows (docs/OFFLINE_STRATEGY.md §8). */
export type SyncIndicatorState =
  | { kind: 'synced'; lastSyncedAt: string | null }
  | { kind: 'syncing' }
  | { kind: 'pending'; count: number }
  | { kind: 'offline'; pending: number }
  | { kind: 'error'; failed: number }
  | { kind: 'conflict'; count: number };

/** Retry backoff for the sync cycle: 2 s doubling up to 5 min. */
export function nextRetryDelayMs(attempt: number): number {
  const base = 2000 * 2 ** Math.max(0, attempt - 1);
  return Math.min(base, 5 * 60 * 1000);
}
