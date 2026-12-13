import type {
  ImageOperationPayload,
  LocalStore,
  OutboxOperation,
  TableName,
} from '@despensa/shared';
import type { LocalImageRow, LocalRecipe, LocalSavedLink, SavedRecipeCopy } from '../local/records';
import { resolveMediaUrl } from '../media';
import { localClock } from '../repositories/synced-repository';

/** Downloads the bytes of a picture. Rejects when it cannot be fetched. */
export type FetchImage = (url: string) => Promise<Blob>;

export interface ThumbnailCacheOptions {
  store: LocalStore;
  fetchImage?: FetchImage;
  /**
   * Most the pictures kept for offline use may take, in bytes. Pictures
   * waiting to be uploaded do not count and are never removed.
   */
  maxBytes?: number;
  /** Downloads running at the same time. */
  concurrency?: number;
  newId?: () => string;
  now?: () => string;
}

export interface ThumbnailRefreshResult {
  downloaded: number;
  removed: number;
  /** Pictures that could not be fetched this time; tried again after the next cycle. */
  failed: number;
}

/** 60 MB: about 1500 thumbnails of 480 px. */
export const DEFAULT_IMAGE_CACHE_BYTES = 60 * 1024 * 1024;

const TABLES: TableName[] = ['recipes', 'savedRecipes', 'savedRecipeCopies', 'images', 'outbox'];

interface Wanted {
  /** `image.url` of the recipe: what tells a current copy from a stale one. */
  url: string;
  thumbnailUrl: string;
}

const defaultFetchImage: FetchImage = async (url) => {
  // Uploads are public files of the API origin: no credentials, plain CORS.
  const response = await fetch(resolveMediaUrl(url), { mode: 'cors', credentials: 'omit' });
  if (!response.ok) throw new Error(`Picture not available: ${response.status}`);
  return response.blob();
};

const sizeOf = (image: LocalImageRow): number =>
  typeof image.blob?.size === 'number' ? image.blob.size : 0;

const oldestFirst = (a: LocalImageRow, b: LocalImageRow): number =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;

/**
 * Pictures of recipes kept on the device so they show offline
 * (OFFLINE_STRATEGY §2): the reduced copy (`thumbnailUrl`) of every own recipe
 * and of every saved recipe still available. They live in the `images` table
 * as `cached` rows, next to the pictures waiting to be uploaded, so web and
 * Android share one mechanism and signing out removes them with the database.
 *
 * Clean-up policy, applied on every refresh:
 * 1. A copy is removed when its recipe is gone (deleted, taken out of the
 *    saved ones, no longer available) or shows another picture now.
 * 2. A picture left behind by an upload that no longer exists is removed.
 * 3. Over `maxBytes`, the oldest copies go first: downloaded thumbnails
 *    before the pictures uploaded from this device. Nothing is downloaded
 *    past the limit.
 * Pictures still waiting to be uploaded are never touched.
 */
export class ThumbnailCache {
  private readonly store: LocalStore;
  private readonly fetchImage: FetchImage;
  private readonly maxBytes: number;
  private readonly concurrency: number;
  private readonly newId: () => string;
  private readonly now: () => string;
  private running: Promise<ThumbnailRefreshResult> | null = null;
  private again = false;
  private stopped = false;

  constructor(options: ThumbnailCacheOptions) {
    this.store = options.store;
    this.fetchImage = options.fetchImage ?? defaultFetchImage;
    this.maxBytes = options.maxBytes ?? DEFAULT_IMAGE_CACHE_BYTES;
    this.concurrency = Math.max(1, options.concurrency ?? 3);
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.now = options.now ?? localClock;
  }

  /**
   * Cleans up and downloads what is missing. One at a time; a request made
   * meanwhile runs right after. Never rejects.
   */
  refresh(): Promise<ThumbnailRefreshResult> {
    if (this.stopped) return Promise.resolve({ downloaded: 0, removed: 0, failed: 0 });
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      let result: ThumbnailRefreshResult = { downloaded: 0, removed: 0, failed: 0 };
      do {
        this.again = false;
        try {
          result = await this.run();
        } catch {
          // The database was closed (sign-out) or is out of space: next cycle.
        }
      } while (this.again && !this.stopped);
      return result;
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** The account is being closed: nothing else is downloaded or written. */
  stop(): void {
    this.stopped = true;
  }

  /** Resolves once no refresh is running. */
  async idle(): Promise<void> {
    await this.running?.catch(() => undefined);
  }

  // ---------------------------------------------------------------------------

  private async run(): Promise<ThumbnailRefreshResult> {
    const { removed, missing, used } = await this.store.transaction(TABLES, (tx) =>
      this.cleanUp(tx),
    );

    let budget = this.maxBytes - used;
    let downloaded = 0;
    let failed = 0;
    const queue = [...missing];
    const worker = async () => {
      for (;;) {
        const next = queue.shift();
        if (!next || budget <= 0 || this.stopped) return;
        const [recipeUid, wanted] = next;
        let blob: Blob;
        try {
          blob = await this.fetchImage(wanted.thumbnailUrl);
        } catch {
          failed += 1;
          continue;
        }
        if (blob.size === 0 || (blob.type !== '' && !blob.type.startsWith('image/'))) {
          failed += 1;
          continue;
        }
        if (this.stopped) return;
        if (blob.size > budget) continue; // would not fit: left for when there is room
        budget -= blob.size;
        if (await this.keep(recipeUid, wanted, blob)) downloaded += 1;
        else budget += blob.size;
      }
    };
    await Promise.all(Array.from({ length: this.concurrency }, worker));
    return { downloaded, removed, failed };
  }

  /** Recipes whose picture should be on the device, by recipe uid. */
  private async wanted(tx: LocalStore): Promise<Map<string, Wanted>> {
    const wanted = new Map<string, Wanted>();
    const add = (recipe: Pick<LocalRecipe, 'uid' | 'image'>) => {
      if (!recipe.image?.url) return;
      wanted.set(recipe.uid, {
        url: recipe.image.url,
        thumbnailUrl: recipe.image.thumbnailUrl || recipe.image.url,
      });
    };
    for (const recipe of await tx.query<LocalRecipe>('recipes')) add(recipe);
    const saved = new Set(
      (await tx.query<LocalSavedLink>('savedRecipes')).map((link) => link.recipeUid),
    );
    for (const copy of await tx.query<SavedRecipeCopy>('savedRecipeCopies')) {
      if (saved.has(copy.uid) && copy.unavailable !== true) add(copy);
    }
    return wanted;
  }

  private async cleanUp(tx: LocalStore): Promise<{
    removed: number;
    missing: Array<[string, Wanted]>;
    used: number;
  }> {
    const wanted = await this.wanted(tx);
    const images = await tx.query<LocalImageRow>('images');
    const queuedOps = (await tx.query<OutboxOperation>('outbox')).filter(
      (op) => op.type === 'image',
    );
    const uploading = new Set<string>();
    const changing = new Set<string>();
    for (const op of queuedOps) {
      changing.add(op.uid);
      const payload = op.payload as ImageOperationPayload;
      if (payload.action === 'put') uploading.add(payload.imageUid);
    }

    let removed = 0;
    const kept: LocalImageRow[] = [];
    const covered = new Set<string>();
    for (const image of images) {
      const isCopy = image.status === 'uploaded' || image.status === 'cached';
      const current = isCopy
        ? wanted.get(image.recipeUid)?.url === image.remoteUrl && !covered.has(image.recipeUid)
        : uploading.has(image.uid);
      if (!current) {
        await tx.delete('images', image.uid);
        removed += 1;
        continue;
      }
      if (isCopy) {
        covered.add(image.recipeUid);
        kept.push(image);
      }
    }

    // Over the limit: thumbnails first, then this device's uploads; oldest first.
    let used = kept.reduce((total, image) => total + sizeOf(image), 0);
    const evictable = [
      ...kept.filter((image) => image.status === 'cached').sort(oldestFirst),
      ...kept.filter((image) => image.status === 'uploaded').sort(oldestFirst),
    ];
    for (const image of evictable) {
      if (used <= this.maxBytes) break;
      await tx.delete('images', image.uid);
      covered.delete(image.recipeUid);
      used -= sizeOf(image);
      removed += 1;
    }

    const missing = [...wanted].filter(
      // A recipe whose picture is being changed here shows the new one already.
      ([recipeUid]) => !covered.has(recipeUid) && !changing.has(recipeUid),
    );
    return { removed, missing, used };
  }

  /** Stores a downloaded picture, unless the recipe changed while it was on its way. */
  private keep(recipeUid: string, wanted: Wanted, blob: Blob): Promise<boolean> {
    return this.store.transaction(TABLES, async (tx) => {
      if ((await this.wanted(tx)).get(recipeUid)?.url !== wanted.url) return false;
      const existing = await tx.query<LocalImageRow>('images', { where: { recipeUid } });
      if (existing.some((image) => image.remoteUrl === wanted.url)) return false;
      await tx.put<LocalImageRow>('images', {
        uid: this.newId(),
        recipeUid,
        status: 'cached',
        blob,
        contentType: blob.type || 'image/jpeg',
        // Unknown without decoding it; nothing reads them for a cached copy.
        width: 0,
        height: 0,
        createdAt: this.now(),
        remoteUrl: wanted.url,
      });
      return true;
    });
  }
}
