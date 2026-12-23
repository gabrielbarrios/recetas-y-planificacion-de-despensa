/**
 * Recipes shared by link (API_SPECIFICATION §6, "Receta compartida"). The
 * owner shares any recipe of theirs, private ones included; whoever has the
 * link reads it without an account and, signed in, saves a copy. The
 * permission and privacy cases are the point of this file and are not trimmed.
 */
import type { Recipe, SharedRecipe } from '@despensa/types';
import { recipeSchema, recipeShareResponseSchema, sharedRecipeSchema } from '@despensa/validation';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  allChanges,
  call,
  createStore,
  createUser,
  expectError,
  type TestUser,
} from '../support/api';
import { LIMITED_API_URL } from '../support/env';
import { uuid } from '../support/ids';
import { searchPublic } from '../support/public-recipes';
import {
  RECIPE_KEYS,
  changesOf,
  createRecipe,
  deleteResource,
  fixture,
  getRecipe,
  globalIngredient,
  globalUnit,
  line,
  uploadImage,
} from '../support/recipes';

interface RecipeShare {
  token: string;
  createdAt: string;
}

interface CopyMeta {
  resolvedTo: 'existing';
  existingUid: string;
}

const share = (token: string | null, recipeUid: string) =>
  call<{ data: RecipeShare }>('PUT', `/recipes/${recipeUid}/share`, { token });

const unshare = (token: string | null, recipeUid: string) =>
  call('DELETE', `/recipes/${recipeUid}/share`, { token });

const openRecipe = (token: string | null, shareToken: string, baseUrl?: string) =>
  call<{ data: SharedRecipe }>('GET', `/shared-recipes/${shareToken}`, { token, baseUrl });

async function copy(
  token: string | null,
  shareToken: string,
  options: { uid?: string; opId?: string } = {},
) {
  const uid = options.uid ?? uuid();
  const response = await call<{ data: Recipe; meta?: CopyMeta }>(
    'POST',
    `/shared-recipes/${shareToken}/copies`,
    { token, opId: options.opId ?? uuid(), body: { data: { uid } } },
  );
  return { ...response, uid };
}

async function shareOk(token: string, recipeUid: string): Promise<RecipeShare> {
  const response = await share(token, recipeUid);
  if (response.status !== 201) throw new Error(`share -> ${response.status} ${response.text}`);
  return response.body.data;
}

/** The owner's current version of a recipe, from their feed. */
async function feedRecipe(user: TestUser, uid: string): Promise<Recipe | null> {
  const changes = changesOf<Recipe>((await allChanges(user.jwt)).changes, 'recipe');
  return changes.filter((change) => change.uid === uid).at(-1)?.record ?? null;
}

const SECRET_STORE = 'Tianguis secreto de la dueña';

let owner: TestUser;
let reader: TestUser;
let other: TestUser;

beforeAll(async () => {
  [owner, reader, other] = await Promise.all([
    createUser('RsOwner'),
    createUser('RsReader'),
    createUser('RsOther'),
  ]);
});

/** A private recipe of the owner with a store on one line, an image and a video. */
async function privateRecipe(name: string): Promise<Recipe> {
  const store = await createStore(owner.jwt, `${SECRET_STORE} ${uuid().slice(0, 6)}`);
  const recipe = await createRecipe(owner.jwt, {
    name,
    visibility: 'private',
    videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    ingredients: [
      line(globalIngredient('Jitomate').uid, '2', 2, 1, globalUnit('Pieza').uid, store.uid),
    ],
  });
  const upload = await uploadImage(owner.jwt, recipe.uid, {
    content: fixture('photo.jpg'),
    type: 'image/jpeg',
  });
  expect(upload.status).toBe(200);
  return upload.body.data;
}

describe('PUT /recipes/:uid/share', () => {
  it('creates the link of a private recipe once; the owner’s feed gets it', async () => {
    const recipe = await createRecipe(owner.jwt, { visibility: 'private' });
    expect(recipe.share).toBeNull();

    const first = await share(owner.jwt, recipe.uid);
    expect(first.status).toBe(201);
    expect(recipeShareResponseSchema.safeParse(first.body).success).toBe(true);
    expect(first.body.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Again: the same link, nothing written.
    const again = await share(owner.jwt, recipe.uid);
    expect(again.status).toBe(200);
    expect(again.body.data).toEqual(first.body.data);

    const inFeed = await feedRecipe(owner, recipe.uid);
    expect(inFeed?.version).toBe(recipe.version + 1);
    expect(inFeed?.share).toEqual(first.body.data);
    expect(Object.keys(inFeed ?? {}).sort()).toEqual(RECIPE_KEYS);
    expect(recipeSchema.safeParse(inFeed).success).toBe(true);
    expect((await getRecipe(owner.jwt, recipe.uid)).body.data.share).toEqual(first.body.data);
  });

  it('a public recipe: the owner sees `share`, other users never do', async () => {
    const recipe = await createRecipe(owner.jwt, { visibility: 'public' });
    await shareOk(owner.jwt, recipe.uid);
    const read = await getRecipe(other.jwt, recipe.uid);
    expect(read.status).toBe(200);
    expect(read.body.data.share).toBeNull();
    const page = await searchPublic(other.jwt, { q: recipe.name });
    expect(page.text).not.toContain('"share"');
  });

  it('somebody else’s recipe (private or public), an unknown or a deleted one: 404', async () => {
    const hidden = await createRecipe(owner.jwt, { visibility: 'private' });
    const open = await createRecipe(owner.jwt, { visibility: 'public' });
    const gone = await createRecipe(owner.jwt);
    expect((await deleteResource('recipes', owner.jwt, gone.uid, gone.version)).status).toBe(204);

    for (const uid of [hidden.uid, open.uid, uuid()]) {
      expectError(await share(other.jwt, uid), 404, 'NOT_FOUND');
      expectError(await unshare(other.jwt, uid), 404, 'NOT_FOUND');
    }
    expectError(await share(owner.jwt, gone.uid), 404, 'NOT_FOUND');
    // Nothing was written to the owner's recipes.
    expect((await feedRecipe(owner, hidden.uid))?.version).toBe(1);
    expect((await feedRecipe(owner, open.uid))?.version).toBe(1);
  });

  it('needs a session', async () => {
    const recipe = await createRecipe(owner.jwt);
    expectError(await share(null, recipe.uid), 401, 'UNAUTHENTICATED');
    expectError(await unshare(null, recipe.uid), 401, 'UNAUTHENTICATED');
  });

  it('another user cannot revoke a shared link', async () => {
    const recipe = await createRecipe(owner.jwt);
    const link = await shareOk(owner.jwt, recipe.uid);
    expectError(await unshare(other.jwt, recipe.uid), 404, 'NOT_FOUND');
    expect((await openRecipe(null, link.token)).status).toBe(200);
  });
});

describe('GET /shared-recipes/:token', () => {
  let recipe: Recipe;
  let link: RecipeShare;

  beforeAll(async () => {
    recipe = await privateRecipe(`Pozole privado ${uuid().slice(0, 6)}`);
    link = await shareOk(owner.jwt, recipe.uid);
  });

  it('without an account: the private recipe, no stores, no link, no owner data', async () => {
    const response = await openRecipe(null, link.token);
    expect(response.status).toBe(200);
    expect(sharedRecipeSchema.safeParse(response.body).success).toBe(true);
    expect(Object.keys(response.body.data).sort()).toEqual([
      'copyUid',
      'isOwner',
      'ownerName',
      'recipe',
    ]);
    const { data } = response.body;
    expect(data).toMatchObject({ ownerName: owner.username, isOwner: false, copyUid: null });
    expect(Object.keys(data.recipe).sort()).toEqual(RECIPE_KEYS);
    expect(data.recipe).toMatchObject({
      uid: recipe.uid,
      name: recipe.name,
      visibility: 'private',
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      owner: { username: owner.username },
      isOwner: false,
      isSaved: false,
      share: null,
      copiedFrom: null,
    });
    expect(data.recipe.image?.url).toBe(recipe.image?.url);
    expect(data.recipe.ingredients.map((item) => [item.storeUid, item.storeName])).toEqual([
      [null, null],
    ]);
    expect(response.text).not.toContain(SECRET_STORE);
    expect(response.text).not.toContain(link.token);
    expect(response.text).not.toContain(owner.email);
    expect(response.text).not.toContain(`"id":${owner.id}`);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    // The image is served like the one of a public recipe.
    expect((await fetch(data.recipe.image!.url)).status).toBe(200);
  });

  it('the recipe stays private everywhere else', async () => {
    expectError(await getRecipe(other.jwt, recipe.uid), 404, 'NOT_FOUND');
    const page = await searchPublic(other.jwt, { q: recipe.name });
    expect(page.status).toBe(200);
    expect(page.body.data.map((item) => item.uid)).not.toContain(recipe.uid);
  });

  it('the owner signed in: isOwner, still without stores nor link', async () => {
    const response = await openRecipe(owner.jwt, link.token);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ isOwner: true, copyUid: null });
    expect(response.body.data.recipe).toMatchObject({ isOwner: true, share: null });
    expect(response.text).not.toContain(SECRET_STORE);
    expect(response.text).not.toContain(link.token);
  });

  it('another user signed in: not the owner, no copy yet', async () => {
    const response = await openRecipe(other.jwt, link.token);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ isOwner: false, copyUid: null });
    expect(response.body.data.recipe.isOwner).toBe(false);
  });

  it('malformed, unknown, revoked and deleted links answer the same 404', async () => {
    const malformed = await openRecipe(null, 'no-es-un-token');
    const unknown = await openRecipe(null, 'A'.repeat(43));
    expectError(malformed, 404, 'NOT_FOUND');
    expectError(unknown, 404, 'NOT_FOUND');

    const revokedRecipe = await createRecipe(owner.jwt);
    const revoked = await shareOk(owner.jwt, revokedRecipe.uid);
    const removed = await unshare(owner.jwt, revokedRecipe.uid);
    expect(removed.status).toBe(204);
    const afterRevoke = await openRecipe(null, revoked.token);
    expectError(afterRevoke, 404, 'NOT_FOUND');
    expectError(await openRecipe(owner.jwt, revoked.token), 404, 'NOT_FOUND');
    // Revoking is a new version: the owner's devices drop the link.
    const inFeed = await feedRecipe(owner, revokedRecipe.uid);
    expect(inFeed?.share).toBeNull();
    expect(inFeed?.version).toBe(revokedRecipe.version + 2);
    // Revoking again changes nothing.
    expect((await unshare(owner.jwt, revokedRecipe.uid)).status).toBe(204);
    expect((await feedRecipe(owner, revokedRecipe.uid))?.version).toBe(revokedRecipe.version + 2);
    // Sharing again makes a new link; the old one stays dead.
    const fresh = await shareOk(owner.jwt, revokedRecipe.uid);
    expect(fresh.token).not.toBe(revoked.token);
    expectError(await openRecipe(null, revoked.token), 404, 'NOT_FOUND');

    const deletedRecipe = await createRecipe(owner.jwt);
    const deletedLink = await shareOk(owner.jwt, deletedRecipe.uid);
    const deleted = await deleteResource('recipes', owner.jwt, deletedRecipe.uid, 2);
    expect(deleted.status).toBe(204);
    const afterDelete = await openRecipe(null, deletedLink.token);
    expectError(afterDelete, 404, 'NOT_FOUND');

    const bodies = [malformed, unknown, afterRevoke, afterDelete].map((response) => response.body);
    for (const body of bodies) expect(body).toEqual(bodies[0]);
  });
});

describe('POST /shared-recipes/:token/copies', () => {
  let recipe: Recipe;
  let link: RecipeShare;
  let made: Awaited<ReturnType<typeof copy>>;

  beforeAll(async () => {
    recipe = await privateRecipe(`Birria privada ${uuid().slice(0, 6)}`);
    link = await shareOk(owner.jwt, recipe.uid);
    made = await copy(reader.jwt, link.token);
  });

  it('needs a session (401) and a live link (404)', async () => {
    expectError(await copy(null, link.token), 401, 'UNAUTHENTICATED');
    expectError(await copy(reader.jwt, 'A'.repeat(43)), 404, 'NOT_FOUND');
    expectError(await copy(reader.jwt, 'corto'), 404, 'NOT_FOUND');
  });

  it('copies the private recipe: private, no stores, keeps video and image, with credit', async () => {
    expect(made.status).toBe(201);
    const copied = made.body.data;
    expect(Object.keys(copied).sort()).toEqual(RECIPE_KEYS);
    expect(recipeSchema.safeParse(copied).success).toBe(true);
    expect(copied).toMatchObject({
      uid: made.uid,
      version: 1,
      name: recipe.name,
      visibility: 'private',
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      owner: { username: reader.username },
      isOwner: true,
      share: null,
      copiedFrom: { recipeUid: recipe.uid, authorName: owner.username },
    });
    expect(copied.ingredients.map((item) => [item.storeUid, item.storeName])).toEqual([
      [null, null],
    ]);
    expect(made.text).not.toContain(SECRET_STORE);
    expect(copied.image).not.toBeNull();
    expect(copied.image?.url).not.toBe(recipe.image?.url);
    expect((await fetch(copied.image!.url)).status).toBe(200);
    // The copy is the reader's: in their feed, not in the owner's.
    expect((await feedRecipe(reader, made.uid))?.uid).toBe(made.uid);
    expect(await feedRecipe(owner, made.uid)).toBeNull();
  });

  it('is idempotent by uid and by the live copy', async () => {
    const retry = await copy(reader.jwt, link.token, { uid: made.uid });
    expect(retry.status).toBe(200);
    expect(retry.body.data.uid).toBe(made.uid);
    expect(retry.body.meta).toBeUndefined();

    const second = await copy(reader.jwt, link.token);
    expect(second.status).toBe(200);
    expect(second.body.data.uid).toBe(made.uid);
    expect(second.body.meta).toEqual({ resolvedTo: 'existing', existingUid: made.uid });
  });

  it('the shared view tells the reader they have a copy', async () => {
    const response = await openRecipe(reader.jwt, link.token);
    expect(response.body.data.copyUid).toBe(made.uid);
    expect(response.body.data.recipe.isSaved).toBe(true);
    // Other users and visitors without an account do not see it.
    expect((await openRecipe(other.jwt, link.token)).body.data.copyUid).toBeNull();
    expect((await openRecipe(null, link.token)).body.data.copyUid).toBeNull();
  });

  it('the owner cannot copy their own recipe: 422', async () => {
    const response = await copy(owner.jwt, link.token);
    expectError(response, 422, 'VALIDATION_ERROR');
    expect(response.body).toMatchObject({
      error: { message: 'No puedes guardar una receta tuya.' },
    });
  });

  it('the private recipe still cannot be copied without the link', async () => {
    const response = await call('POST', `/recipes/${recipe.uid}/copies`, {
      token: other.jwt,
      opId: uuid(),
      body: { data: { uid: uuid() } },
    });
    expectError(response, 404, 'NOT_FOUND');
  });

  it('a revoked link cannot be copied; the copy already made stays', async () => {
    const extra = await createRecipe(owner.jwt, { visibility: 'private' });
    const extraLink = await shareOk(owner.jwt, extra.uid);
    const kept = await copy(other.jwt, extraLink.token);
    expect(kept.status).toBe(201);
    expect((await unshare(owner.jwt, extra.uid)).status).toBe(204);
    expectError(await copy(reader.jwt, extraLink.token), 404, 'NOT_FOUND');
    expect((await getRecipe(other.jwt, kept.uid)).status).toBe(200);
  });
});

describe.skipIf(LIMITED_API_URL === null)('rate limit of the shared recipes', () => {
  it('reading is limited per IP, with or without a session', async () => {
    const baseUrl = LIMITED_API_URL ?? '';
    // Created on the main instance: the limited one has low write limits.
    const recipe = await createRecipe(owner.jwt);
    const link = await shareOk(owner.jwt, recipe.uid);
    const statuses: number[] = [];
    // SHARED_RECIPE_RATE_LIMIT_MAX=5 per minute on this instance (scripts/run.mjs).
    for (let index = 0; index < 5; index += 1) {
      statuses.push(
        (await openRecipe(index % 2 === 0 ? null : reader.jwt, link.token, baseUrl)).status,
      );
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200]);
    // Same IP: a session does not get a counter of its own.
    for (const token of [null, other.jwt]) {
      const limited = await openRecipe(token, link.token, baseUrl);
      expectError(limited, 429, 'RATE_LIMITED');
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    }
    // The public search keeps its own count.
    expect((await searchPublic(reader.jwt, {}, baseUrl)).status).toBe(200);
  });
});
