/**
 * Optional YouTube video of a recipe (TASKS O.4, API_SPECIFICATION §5):
 * any common link form is stored as the canonical watch URL, empty means
 * none, anything else is a 422 on `videoUrl`. Readers of a public recipe see
 * it, and copies keep it.
 */
import type { Recipe } from '@despensa/types';
import { recipeSchema } from '@despensa/validation';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  allChanges,
  call,
  createUser,
  detailPaths,
  expectError,
  type TestUser,
} from '../support/api';
import { uuid } from '../support/ids';
import { changesOf, createRecipe, getRecipe, putRecipe, recipeData } from '../support/recipes';

const VIDEO_ID = 'dQw4w9WgXcQ';
const CANONICAL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;
const INVALID_MESSAGE = 'Pega un enlace de un video de YouTube (youtube.com o youtu.be).';

let author: TestUser;
let reader: TestUser;

beforeAll(async () => {
  [author, reader] = await Promise.all([createUser('VidAuthor'), createUser('VidReader')]);
});

describe('PUT /recipes/:uid — videoUrl', () => {
  it.each([
    ['watch', `https://www.youtube.com/watch?v=${VIDEO_ID}&t=42s`],
    ['watch without www nor scheme', `youtube.com/watch?v=${VIDEO_ID}`],
    ['mobile', `https://m.youtube.com/watch?v=${VIDEO_ID}`],
    ['youtu.be', `https://youtu.be/${VIDEO_ID}?si=abc`],
    ['shorts', `https://www.youtube.com/shorts/${VIDEO_ID}`],
    ['embed', `https://www.youtube.com/embed/${VIDEO_ID}`],
    ['surrounded by spaces', `  https://youtu.be/${VIDEO_ID}  `],
  ])('%s link → stored and returned as the canonical watch URL', async (_label, videoUrl) => {
    const response = await putRecipe(author.jwt, recipeData({ videoUrl }));
    expect(response.status, response.text).toBe(201);
    expect(response.body.data.videoUrl).toBe(CANONICAL);
    expect(recipeSchema.safeParse(response.body.data).success).toBe(true);
    expect((await getRecipe(author.jwt, response.uid)).body.data.videoUrl).toBe(CANONICAL);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['empty', ''],
    ['blank', '   '],
  ])('%s → null', async (_label, videoUrl) => {
    const data = recipeData(videoUrl === undefined ? {} : { videoUrl });
    const response = await putRecipe(author.jwt, data);
    expect(response.status, response.text).toBe(201);
    expect(response.body.data.videoUrl).toBeNull();
  });

  it.each([
    ['vimeo', 'https://vimeo.com/76979871'],
    ['random text', 'mi video de la abuela'],
    ['youtube without video', 'https://www.youtube.com/'],
    ['look-alike domain', `https://youtube.com.evil.example/watch?v=${VIDEO_ID}`],
    ['not a string', 42],
  ])('%s → 422 on videoUrl, nothing written', async (_label, videoUrl) => {
    const response = await putRecipe(author.jwt, recipeData({ videoUrl }));
    const error = expectError(response, 422, 'VALIDATION_ERROR');
    expect(detailPaths(response)).toEqual(['videoUrl']);
    if (typeof videoUrl === 'string') {
      expect((error.details as { message: string }[])[0]?.message).toBe(INVALID_MESSAGE);
    }
    expectError(await getRecipe(author.jwt, response.uid), 404, 'NOT_FOUND');
  });

  it('an edit can change it and clear it; the feed carries each version', async () => {
    const created = await putRecipe(author.jwt, recipeData({ videoUrl: CANONICAL }));
    expect(created.status).toBe(201);
    const data = recipeData({ name: created.body.data.name });

    const changed = await putRecipe(
      author.jwt,
      { ...data, videoUrl: 'https://youtu.be/aaaaaaaaaaa' },
      { uid: created.uid, baseVersion: 1 },
    );
    expect(changed.status, changed.text).toBe(200);
    expect(changed.body.data.videoUrl).toBe('https://www.youtube.com/watch?v=aaaaaaaaaaa');

    const cleared = await putRecipe(
      author.jwt,
      { ...data, videoUrl: '' },
      { uid: created.uid, baseVersion: 2 },
    );
    expect(cleared.status, cleared.text).toBe(200);
    expect(cleared.body.data.videoUrl).toBeNull();
    expect((await getRecipe(author.jwt, created.uid)).body.data.videoUrl).toBeNull();

    // Leaving it out of the body also clears it: PUT replaces the whole recipe.
    const again = await putRecipe(
      author.jwt,
      { ...data, videoUrl: CANONICAL },
      { uid: created.uid, baseVersion: 3 },
    );
    expect(again.body.data.videoUrl).toBe(CANONICAL);
    const omitted = await putRecipe(author.jwt, data, { uid: created.uid, baseVersion: 4 });
    expect(omitted.status).toBe(200);
    expect(omitted.body.data.videoUrl).toBeNull();

    const feed = changesOf<Recipe>((await allChanges(author.jwt)).changes, 'recipe').filter(
      (change) => change.uid === created.uid,
    );
    expect(feed.at(-1)?.record?.videoUrl).toBeNull();
    expect(feed.at(-1)?.record?.version).toBe(5);
  });
});

describe('videoUrl for other readers and copies', () => {
  let original: Recipe;

  beforeAll(async () => {
    original = await createRecipe(author.jwt, {
      visibility: 'public',
      videoUrl: `https://youtu.be/${VIDEO_ID}`,
    });
  });

  it('another user reading a public recipe sees its video', async () => {
    const detail = await getRecipe(reader.jwt, original.uid);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({ isOwner: false, videoUrl: CANONICAL });
  });

  it('a copy keeps the video of the original', async () => {
    const uid = uuid();
    const response = await call<{ data: Recipe }>('POST', `/recipes/${original.uid}/copies`, {
      token: reader.jwt,
      opId: uuid(),
      body: { data: { uid } },
    });
    expect(response.status, response.text).toBe(201);
    expect(response.body.data).toMatchObject({
      uid,
      videoUrl: CANONICAL,
      copiedFrom: { recipeUid: original.uid },
    });
    expect((await getRecipe(reader.jwt, uid)).body.data.videoUrl).toBe(CANONICAL);
  });

  it('an invalid link is reported on videoUrl only, with its message', async () => {
    const response = await putRecipe(reader.jwt, recipeData({ videoUrl: 'ftp://nada' }));
    const error = expectError(response, 422, 'VALIDATION_ERROR');
    expect(error.details).toEqual([{ path: 'videoUrl', message: INVALID_MESSAGE }]);
  });
});
