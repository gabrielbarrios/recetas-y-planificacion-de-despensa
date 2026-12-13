// @vitest-environment node
import { MemoryLocalStore, type OutboxOperation } from '@despensa/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestWorkspace, draft, picture, type TestWorkspace } from '@/test/harness';
import type { LocalImageRow, LocalRecipe } from '../local/records';
import { pickLocalImage } from '../repositories/recipes-repository';
import { ThumbnailCache, type FetchImage } from './thumbnail-cache';

const blobOf = (bytes: number, type = 'image/webp') => new Blob([new Uint8Array(bytes)], { type });

describe('ThumbnailCache', () => {
  let ws: TestWorkspace;
  let fetchImage: ReturnType<typeof vi.fn<FetchImage>>;
  let cache: ThumbnailCache;

  const images = () => ws.store.query<LocalImageRow>('images', { orderBy: 'recipeUid' });
  const create = (maxBytes?: number) =>
    new ThumbnailCache({ store: ws.store, fetchImage, maxBytes });

  /** A recipe of the tester whose picture is on the server but not on this device. */
  const remoteRecipeWithPicture = async (name: string) => {
    const recipe = await ws.recipes.save(draft({ name }));
    await ws.engine.runCycle();
    const image = {
      url: `http://api.test/uploads/${name}.webp`,
      thumbnailUrl: `http://api.test/uploads/thumb_${name}.webp`,
      width: 1200,
      height: 900,
    };
    const stored = (await ws.store.get<LocalRecipe>('recipes', recipe.uid)) as LocalRecipe;
    await ws.store.put<LocalRecipe>('recipes', { ...stored, image });
    return { ...stored, image };
  };

  beforeEach(async () => {
    // The in-memory adapter keeps Blobs as they are.
    ws = createTestWorkspace({ store: new MemoryLocalStore() });
    await ws.catalog.seed();
    fetchImage = vi.fn<FetchImage>(async () => blobOf(1000));
    cache = create();
  });

  afterEach(async () => {
    await ws.store.destroy();
  });

  it('downloads the thumbnail of each own recipe once and shows it for that recipe', async () => {
    const sopa = await remoteRecipeWithPicture('sopa');
    await ws.recipes.save(draft({ name: 'Sin foto' }));

    expect(await cache.refresh()).toEqual({ downloaded: 1, removed: 0, failed: 0 });

    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(fetchImage).toHaveBeenCalledWith('http://api.test/uploads/thumb_sopa.webp');
    const stored = await images();
    expect(stored).toMatchObject([
      {
        recipeUid: sopa.uid,
        status: 'cached',
        remoteUrl: 'http://api.test/uploads/sopa.webp',
        contentType: 'image/webp',
      },
    ]);
    expect(stored[0]?.blob.size).toBe(1000);
    expect(pickLocalImage(sopa, stored)?.uid).toBe(stored[0]?.uid);

    // Already on the device: nothing is asked again.
    expect(await cache.refresh()).toEqual({ downloaded: 0, removed: 0, failed: 0 });
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });

  it('downloads the thumbnail of the saved recipes that are still available', async () => {
    const image = (name: string) => ({
      url: `http://api.test/uploads/${name}.webp`,
      thumbnailUrl: `http://api.test/uploads/thumb_${name}.webp`,
      width: 800,
      height: 800,
    });
    const tacos = ws.server.publishForeign({ name: 'Tacos', image: image('tacos') });
    const mole = ws.server.publishForeign({ name: 'Mole', image: image('mole') });
    await ws.savedRecipes.save(tacos);
    await ws.savedRecipes.save(mole);
    await ws.engine.runCycle();

    await cache.refresh();
    expect((await images()).map((row) => row.recipeUid).sort()).toEqual(
      [tacos.uid, mole.uid].sort(),
    );

    // Its author made it private: the copy leaves the device with its content.
    ws.server.hideForeign(mole.uid);
    await ws.refreshSaved();
    expect(await cache.refresh()).toMatchObject({ removed: 1 });
    expect((await images()).map((row) => row.recipeUid)).toEqual([tacos.uid]);

    // Taken out of the saved ones: its picture goes too.
    await ws.savedRecipes.unsave(tacos.uid);
    expect(await cache.refresh()).toMatchObject({ removed: 1 });
    expect(await images()).toEqual([]);
  });

  it('replaces the copy when the recipe shows another picture and drops it when the recipe is deleted', async () => {
    const sopa = await remoteRecipeWithPicture('sopa');
    await cache.refresh();

    // Another device changed the picture.
    await ws.store.put<LocalRecipe>('recipes', {
      ...sopa,
      image: { ...sopa.image, url: 'http://api.test/uploads/nueva.webp', thumbnailUrl: '' },
    });
    expect(await cache.refresh()).toEqual({ downloaded: 1, removed: 1, failed: 0 });
    // Without a reduced copy, the picture itself is downloaded.
    expect(fetchImage).toHaveBeenLastCalledWith('http://api.test/uploads/nueva.webp');
    expect(await images()).toMatchObject([{ remoteUrl: 'http://api.test/uploads/nueva.webp' }]);

    await ws.store.delete('recipes', sopa.uid);
    expect(await cache.refresh()).toEqual({ downloaded: 0, removed: 1, failed: 0 });
    expect(await images()).toEqual([]);
  });

  it('never touches a picture waiting to be uploaded, and does not download over it', async () => {
    const recipe = await ws.recipes.save(draft({ name: 'Guacamole' }), {
      image: { kind: 'replace', image: picture() },
    });

    expect(await cache.refresh()).toEqual({ downloaded: 0, removed: 0, failed: 0 });
    expect(await images()).toMatchObject([{ recipeUid: recipe.uid, status: 'pending' }]);

    // Uploaded: the copy made from this device stays as the offline picture.
    await ws.engine.runCycle();
    expect(await cache.refresh()).toEqual({ downloaded: 0, removed: 0, failed: 0 });
    expect(await images()).toMatchObject([{ recipeUid: recipe.uid, status: 'uploaded' }]);
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it('removes a picture left behind by an upload that no longer exists', async () => {
    const recipe = await ws.recipes.save(draft({ name: 'Guacamole' }), {
      image: { kind: 'replace', image: picture() },
    });
    const queued = (await ws.outbox()).find((op) => op.type === 'image') as OutboxOperation;
    await ws.store.delete('outbox', queued.opId);

    expect(await cache.refresh()).toMatchObject({ removed: 1 });
    expect(await images()).toEqual([]);
    expect(await ws.store.get('recipes', recipe.uid)).toBeDefined();
  });

  it('a picture that cannot be fetched is left for the next time, without failing the rest', async () => {
    const a = await remoteRecipeWithPicture('a');
    const b = await remoteRecipeWithPicture('b');
    fetchImage.mockImplementation(async (url) => {
      if (url.includes('thumb_a')) throw new TypeError('Failed to fetch');
      return blobOf(500);
    });

    expect(await cache.refresh()).toEqual({ downloaded: 1, removed: 0, failed: 1 });
    expect((await images()).map((row) => row.recipeUid)).toEqual([b.uid]);

    fetchImage.mockImplementation(async () => blobOf(500));
    expect(await cache.refresh()).toEqual({ downloaded: 1, removed: 0, failed: 0 });
    expect((await images()).map((row) => row.recipeUid).sort()).toEqual([a.uid, b.uid].sort());
  });

  it('does not keep an answer that is not a picture', async () => {
    await remoteRecipeWithPicture('sopa');
    fetchImage.mockResolvedValueOnce(blobOf(300, 'text/html'));
    expect(await cache.refresh()).toEqual({ downloaded: 0, removed: 0, failed: 1 });
    fetchImage.mockResolvedValueOnce(blobOf(0));
    expect(await cache.refresh()).toEqual({ downloaded: 0, removed: 0, failed: 1 });
    expect(await images()).toEqual([]);
  });

  it('stops downloading at the size limit', async () => {
    await remoteRecipeWithPicture('a');
    await remoteRecipeWithPicture('b');
    await remoteRecipeWithPicture('c');
    cache = new ThumbnailCache({ store: ws.store, fetchImage, maxBytes: 2500, concurrency: 1 });

    expect(await cache.refresh()).toMatchObject({ downloaded: 2 });
    expect(await images()).toHaveLength(2);
    // Nothing is evicted to make room, so the next refresh does not download and delete in turns.
    expect(await cache.refresh()).toMatchObject({ downloaded: 0, removed: 0 });
    expect(await images()).toHaveLength(2);
  });

  it('over the limit, removes the oldest thumbnails first and keeps what is being uploaded', async () => {
    const a = await remoteRecipeWithPicture('a');
    const b = await remoteRecipeWithPicture('b');
    await cache.refresh();
    const uploading = await ws.recipes.save(draft({ name: 'Con foto nueva' }), {
      image: { kind: 'replace', image: picture(4000) },
    });
    const [first] = (await images())
      .filter((row) => row.status === 'cached')
      .sort((x, y) => (x.createdAt < y.createdAt ? -1 : 1));

    // Room for one thumbnail only.
    cache = create(1500);
    expect(await cache.refresh()).toMatchObject({ removed: 1, downloaded: 0 });

    const left = await images();
    expect(left.map((row) => row.status).sort()).toEqual(['cached', 'pending']);
    expect(left.find((row) => row.status === 'pending')?.recipeUid).toBe(uploading.uid);
    expect(left.find((row) => row.status === 'cached')?.uid).not.toBe(first?.uid);
    expect([a.uid, b.uid]).toContain(left.find((row) => row.status === 'cached')?.recipeUid);
  });

  it('runs one refresh at a time', async () => {
    await remoteRecipeWithPicture('sopa');
    let release: (blob: Blob) => void = () => undefined;
    fetchImage.mockImplementationOnce(() => new Promise<Blob>((resolve) => (release = resolve)));

    const first = cache.refresh();
    const second = cache.refresh();
    await vi.waitFor(() => expect(fetchImage).toHaveBeenCalledTimes(1));
    release(blobOf(800));
    await Promise.all([first, second]);

    expect(await images()).toHaveLength(1);
    expect(fetchImage).toHaveBeenCalledTimes(1);
  });

  it('does not keep a picture whose recipe changed while it was being downloaded', async () => {
    const sopa = await remoteRecipeWithPicture('sopa');
    fetchImage.mockImplementationOnce(async () => {
      await ws.store.delete('recipes', sopa.uid);
      return blobOf(800);
    });

    expect(await cache.refresh()).toEqual({ downloaded: 0, removed: 0, failed: 0 });
    expect(await images()).toEqual([]);
  });

  it('never rejects, even if the database is gone', async () => {
    await ws.store.destroy();
    const closed = new ThumbnailCache({
      store: {
        ...ws.store,
        transaction: () => Promise.reject(new Error('closed')),
      } as never,
      fetchImage,
    });
    await expect(closed.refresh()).resolves.toEqual({ downloaded: 0, removed: 0, failed: 0 });
  });
});
