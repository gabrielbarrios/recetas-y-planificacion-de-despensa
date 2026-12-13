import {
  ENTITY_PATHS,
  isShoppingCheck,
  type ImageOperationPayload,
  type LocalImage,
  type OutboxOperation,
  type PullOutcome,
  type PushOutcome,
  type ShoppingCheckPayload,
  type SyncChangesPage,
  type SyncedResource,
  type SyncRetryReason,
  type SyncTransport,
  type WriteEnvelope,
} from '@despensa/shared';
import type { ApiItem } from '@despensa/types';
import { catalogResolutionMetaSchema } from '@despensa/validation';
import type { ApiClient } from '../api/client';
import { isApiError, isNetworkError, type ApiError } from '../api/errors';

type Retry = { kind: 'retry'; reason: SyncRetryReason; retryAfterMs?: number };

/** Errors after which the same request may succeed later, unchanged. */
function asRetry(error: unknown): Retry | null {
  if (isNetworkError(error)) return { kind: 'retry', reason: 'network' };
  if (!isApiError(error)) return null;
  if (error.status === 401) return { kind: 'retry', reason: 'auth' };
  if (error.status === 429) {
    return {
      kind: 'retry',
      reason: 'rate-limited',
      retryAfterMs: error.retryAfterSeconds === null ? undefined : error.retryAfterSeconds * 1000,
    };
  }
  if (error.status === 408 || error.status >= 500) return { kind: 'retry', reason: 'server' };
  return null;
}

function conflictCurrent(error: ApiError): unknown | null {
  const details = error.details;
  if (typeof details === 'object' && details !== null && 'current' in details) {
    return (details as { current: unknown }).current ?? null;
  }
  return null;
}

/** Uploads take longer than JSON writes, above all on a phone connection. */
const UPLOAD_TIMEOUT_MS = 90_000;

const FILE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** What a refused operation becomes; shared by data and image operations. */
function asRefusal(error: unknown): PushOutcome {
  const retry = asRetry(error);
  if (retry) return retry;
  if (isApiError(error)) {
    if (error.code === 'VERSION_CONFLICT')
      return { kind: 'conflict', current: conflictCurrent(error) };
    return { kind: 'rejected', message: error.message, code: error.code };
  }
  throw error;
}

/**
 * Sync over the REST API: idempotent PUT/DELETE per queued operation and the
 * paginated change feed (docs/API_SPECIFICATION.md §1 and §8). Translates HTTP
 * results into the outcomes the shared engine understands.
 */
export function createHttpSyncTransport(client: ApiClient): SyncTransport {
  return {
    async push(op: OutboxOperation): Promise<PushOutcome> {
      const path = `/${ENTITY_PATHS[op.entity]}/${encodeURIComponent(op.uid)}`;
      try {
        if (op.type === 'delete') {
          await client.request('DELETE', path, {
            query: { baseVersion: op.baseVersion },
            idempotencyKey: op.opId,
          });
          return { kind: 'applied', record: null };
        }

        if (isShoppingCheck(op)) {
          // The one write without a base version: the latest mark wins
          // (API_SPECIFICATION §7). `listUid` is only for the local queue.
          const { checked, checkedAt } = op.payload as ShoppingCheckPayload;
          const marked = await client.request<ApiItem<SyncedResource>>('PATCH', path, {
            body: { data: { checked, checkedAt } },
            idempotencyKey: op.opId,
          });
          if (!marked?.data || typeof marked.data.version !== 'number') {
            return { kind: 'retry', reason: 'server' };
          }
          return { kind: 'applied', record: marked.data };
        }

        const body: WriteEnvelope<unknown> = { baseVersion: op.baseVersion, data: op.payload };
        const response = await client.request<ApiItem<SyncedResource> & { meta?: unknown }>(
          'PUT',
          path,
          { body, idempotencyKey: op.opId },
        );
        // A custom ingredient or unit that already exists in the global catalog
        // is not created: the answer is the global entry (API_SPECIFICATION §3).
        const resolution = catalogResolutionMetaSchema.safeParse(response?.meta);
        if (resolution.success && response?.data) {
          return { kind: 'resolved', globalUid: resolution.data.globalUid, entry: response.data };
        }
        if (!response?.data || typeof response.data.version !== 'number') {
          return { kind: 'retry', reason: 'server' };
        }
        return { kind: 'applied', record: response.data };
      } catch (error) {
        // Taking a recipe out of the saved ones when the server no longer has
        // the link (it removes them itself when the recipe stops being public,
        // decision Q-05): that is the state the user asked for.
        if (
          op.type === 'delete' &&
          op.entity === 'saved-recipe' &&
          isApiError(error) &&
          error.status === 404
        ) {
          return { kind: 'applied', record: null };
        }
        // The product is gone: its list was generated again (here or on
        // another device) or deleted with its plan. Nothing to tell the user.
        if (isShoppingCheck(op) && isApiError(error) && error.status === 404) {
          return { kind: 'discarded' };
        }
        return asRefusal(error);
      }
    },

    async pushImage(op: OutboxOperation, image: LocalImage | null): Promise<PushOutcome> {
      const path = `/${ENTITY_PATHS[op.entity]}/${encodeURIComponent(op.uid)}/image`;
      const payload = op.payload as ImageOperationPayload;
      try {
        let response: ApiItem<SyncedResource> | undefined;
        if (payload.action === 'delete') {
          response = await client.request('DELETE', path, { idempotencyKey: op.opId });
        } else {
          if (!image || !(image.blob instanceof Blob)) {
            return {
              kind: 'rejected',
              message: 'La foto ya no está guardada en este dispositivo.',
            };
          }
          const formData = new FormData();
          const extension = FILE_EXTENSIONS[image.contentType] ?? 'jpg';
          formData.append('file', image.blob, `receta.${extension}`);
          response = await client.request('PUT', path, {
            formData,
            idempotencyKey: op.opId,
            timeoutMs: UPLOAD_TIMEOUT_MS,
          });
        }
        if (!response?.data || typeof response.data.version !== 'number') {
          return { kind: 'retry', reason: 'server' };
        }
        return { kind: 'applied', record: response.data };
      } catch (error) {
        return asRefusal(error);
      }
    },

    async pull(cursor: number, limit: number): Promise<PullOutcome> {
      try {
        const response = await client.request<ApiItem<SyncChangesPage>>('GET', '/sync/changes', {
          query: { cursor, limit },
        });
        const page = response?.data;
        if (!page || !Array.isArray(page.changes) || typeof page.nextCursor !== 'number') {
          return { kind: 'retry', reason: 'server' };
        }
        return { kind: 'page', page };
      } catch (error) {
        const retry = asRetry(error);
        if (retry) return retry;
        if (isApiError(error)) {
          if (error.code === 'CURSOR_EXPIRED' || error.status === 410)
            return { kind: 'cursor-expired' };
          // Any other refusal of the feed cannot be fixed by the user: try again later.
          return { kind: 'retry', reason: 'server' };
        }
        throw error;
      }
    },
  };
}
