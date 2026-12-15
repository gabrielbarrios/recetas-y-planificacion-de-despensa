import { randomBytes } from 'node:crypto';
import { copyFile, open, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RECIPE_LIMITS } from '@despensa/shared';
import type { Recipe } from '@despensa/types';
import { RECIPE_UID } from '../catalog/models';
import { recipeEntity } from '../sync/entities/recipe';
import { lockSyncState, nextChangeSeq, type SqlExecutor } from '../sync/sync-state';
import { findByUid, type SyncedRow } from '../sync/synced-resource';
import { fileTooLarge, notFound, unsupportedMediaType, validationError } from '../utils/api-error';
import type { Ctx } from '../utils/context';
import { toAbsoluteUrl } from '../utils/public-url';
import { serializeOwnRecipe, type ImageFile, type RecipeRow } from './serialize';

type ImageType = {
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: '.jpg' | '.png' | '.webp';
};

export interface UploadedImage extends ImageType {
  filepath: string;
  size: number;
}

/** A file as koa-body (formidable) leaves it in ctx.request.files. */
interface IncomingFile {
  filepath?: unknown;
  size?: unknown;
}

interface UploadService {
  upload(input: {
    data: { fileInfo: { name: string } };
    files: Record<string, unknown>;
  }): Promise<ImageFile[]>;
  remove(file: ImageFile): Promise<unknown>;
}

interface ImageManipulationService {
  isFaultyImage(file: { filepath: string }): Promise<boolean>;
}

const uploadPlugin = () => strapi.plugin('upload');
const uploadService = () => uploadPlugin().service('upload') as UploadService;

const startsWith = (bytes: Buffer, signature: number[], offset = 0): boolean =>
  signature.every((byte, index) => bytes[offset + index] === byte);

/**
 * Real type of a file by its first bytes. The MIME type and the file name the
 * client declares are never trusted: a script renamed to .jpg is not an image.
 */
export function detectImageType(head: Buffer): ImageType | null {
  if (startsWith(head, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', ext: '.jpg' };
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mime: 'image/png', ext: '.png' };
  }
  // "RIFF" <size> "WEBP"
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

async function readHead(filepath: string, length: number): Promise<Buffer> {
  const handle = await open(filepath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

const ONE_FILE = 'Envía una sola imagen en el campo «file».';

/**
 * Validates the multipart body of PUT /recipes/:uid/image: exactly one file,
 * in the field `file`, at most 5 MB, whose content really is a JPEG, PNG or
 * WebP image that decodes.
 */
export async function readUploadedImage(ctx: Ctx): Promise<UploadedImage> {
  const files = ((ctx.request as { files?: Record<string, unknown> }).files ?? {}) as Record<
    string,
    IncomingFile | IncomingFile[] | undefined
  >;
  const fields = Object.keys(files);
  const file = files.file;
  if (fields.length !== 1 || !file || Array.isArray(file)) {
    throw validationError([{ path: 'file', message: ONE_FILE }]);
  }
  const { filepath, size } = file;
  if (typeof filepath !== 'string' || typeof size !== 'number') {
    throw validationError([{ path: 'file', message: ONE_FILE }]);
  }
  if (size === 0) throw validationError([{ path: 'file', message: 'El archivo está vacío.' }]);
  if (size > RECIPE_LIMITS.imageMaxBytes) throw fileTooLarge(RECIPE_LIMITS.imageMaxBytes);

  const type = detectImageType(await readHead(filepath, 12));
  if (!type) throw unsupportedMediaType();

  // The signature only says what the file claims to be: decode it to be sure.
  // This also refuses images beyond `upload.sharp.limitInputPixels`.
  const images = uploadPlugin().service('image-manipulation') as ImageManipulationService;
  if (await images.isFaultyImage({ filepath })) {
    throw unsupportedMediaType('La imagen está dañada o no se puede leer.');
  }

  return { filepath, size, ...type };
}

/** The caller's live recipe, or the error the caller must get instead. */
function assertOwnLive(row: SyncedRow | null, ownerId: number): RecipeRow {
  if (!row) throw notFound();
  if (row.owner?.id !== ownerId) throw recipeEntity.foreignError?.(row) ?? notFound();
  if (row.deletedAt) throw notFound();
  return row as RecipeRow;
}

async function reload(id: number): Promise<Recipe> {
  const row: SyncedRow | null = await strapi.db
    .query(RECIPE_UID)
    .findOne({ where: { id }, populate: recipeEntity.populate });
  if (!row) throw notFound();
  return serializeOwnRecipe(row);
}

/** Deletes a stored file and its formats, in the storage and in the database. */
async function removeStoredImage(file: ImageFile): Promise<void> {
  try {
    await uploadService().remove(file);
  } catch (error) {
    // The recipe no longer points at it; a leftover file is not worth failing for.
    strapi.log.error(`Could not remove the replaced recipe image ${file.id}`);
    strapi.log.error(error);
  }
}

/** Deletes what the provider stored for a file whose database row was rolled back. */
export async function discardUpload(file: ImageFile): Promise<void> {
  const provider = uploadPlugin().provider as { delete(file: unknown): Promise<unknown> };
  const formats = Object.values(file.formats ?? {}).filter((format) => format !== undefined);
  await Promise.allSettled([file, ...formats].map((stored) => provider.delete(stored)));
}

interface ImageWrite {
  ownerId: number;
  uid: string;
  opId: string;
}

/**
 * Replaces or removes the image of a recipe. Unlike every other write it
 * takes no baseVersion: the image is replaced as a whole and the last write
 * wins (docs/API_SPECIFICATION.md §5). It still goes through the user's lock,
 * increments `version` and takes a `changeSeq`, so other devices pull it.
 * A retry with the same Idempotency-Key returns the current recipe untouched.
 */
async function writeImage(
  input: ImageWrite,
  store: (() => Promise<ImageFile>) | null,
): Promise<Recipe> {
  const { ownerId, uid, opId } = input;
  // Filled inside the transaction callback, read after it.
  const files: { uploaded: ImageFile | null; replaced: ImageFile | null } = {
    uploaded: null,
    replaced: null,
  };

  let recipe: Recipe;
  try {
    recipe = await strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
      await lockSyncState(trx, ownerId);

      const row = assertOwnLive(await findByUid(recipeEntity, uid), ownerId);
      if (row.lastOpId === opId) return serializeOwnRecipe(row);
      // Nothing to remove: no change, no new version.
      if (!store && !row.image) return serializeOwnRecipe(row);

      if (store) files.uploaded = await store();
      files.replaced = row.image ?? null;

      const changeSeq = await nextChangeSeq(trx, ownerId);
      await strapi.db.query(RECIPE_UID).update({
        where: { id: row.id },
        data: {
          image: files.uploaded?.id ?? null,
          version: row.version + 1,
          changeSeq,
          lastOpId: opId,
        },
      });
      return reload(row.id);
    });
  } catch (error) {
    if (files.uploaded) await discardUpload(files.uploaded);
    throw error;
  }

  // Only once the change is committed: a rollback must not leave the recipe
  // pointing at a file that is gone.
  if (files.replaced) await removeStoredImage(files.replaced);
  return recipe;
}

/** Stores a file under a random name the client never chose, with its reduced copies. */
async function storeImage(filepath: string, size: number, type: ImageType): Promise<ImageFile> {
  const name = `receta-${randomBytes(16).toString('hex')}${type.ext}`;
  const [file] = await uploadService().upload({
    data: { fileInfo: { name } },
    files: {
      filepath,
      originalFilename: name,
      mimetype: type.mime,
      detectedMimeType: type.mime,
      size,
    },
  });
  if (!file) throw new Error('The upload service returned no file');
  return file;
}

/** Copies the bytes of a stored file to `target`, whatever the provider. */
async function fetchStoredFile(file: ImageFile, target: string): Promise<void> {
  if (file.provider === 'local' && file.url.startsWith('/')) {
    const publicDir = strapi.dirs.static.public;
    const source = path.resolve(publicDir, `.${file.url}`);
    if (!source.startsWith(`${path.resolve(publicDir)}${path.sep}`)) {
      throw new Error(`Stored file ${file.id} points outside the public folder`);
    }
    await copyFile(source, target);
    return;
  }
  const response = await fetch(toAbsoluteUrl(file.url));
  if (!response.ok) throw new Error(`Stored file ${file.id} answered ${response.status}`);
  await writeFile(target, Buffer.from(await response.arrayBuffer()));
}

/**
 * Stores a new, independent file with the same picture as `file`: a copy of
 * a recipe gets its own image, so replacing or purging the original's never
 * touches it. Returns null, and logs why, when the original cannot be read
 * (its file is gone from the storage): the copy is then made without image.
 * Errors of the upload itself are thrown, so the caller's transaction rolls
 * back; the caller discards the stored file (`discardUpload`) on rollback.
 */
export async function duplicateImage(file: ImageFile): Promise<ImageFile | null> {
  const temp = path.join(os.tmpdir(), `despensa-copy-${randomBytes(12).toString('hex')}`);
  try {
    let type: ImageType | null;
    let size: number;
    try {
      await fetchStoredFile(file, temp);
      size = (await stat(temp)).size;
      type = size > 0 ? detectImageType(await readHead(temp, 12)) : null;
      if (!type) throw new Error(`Stored file ${file.id} is not a JPEG, PNG or WebP image`);
    } catch (error) {
      strapi.log.warn(
        `Recipe copy made without image: could not read file ${file.id} (${error instanceof Error ? error.message : String(error)})`,
      );
      return null;
    }
    return await storeImage(temp, size, type);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function setRecipeImage(
  input: ImageWrite & { readFile: () => Promise<UploadedImage> },
): Promise<Recipe> {
  // Cheap answers first, before the file is looked at: a recipe the caller
  // cannot write, and the retry of an upload that already went through.
  const current = assertOwnLive(await findByUid(recipeEntity, input.uid), input.ownerId);
  if (current.lastOpId === input.opId) return serializeOwnRecipe(current);

  const image = await input.readFile();

  // The stored name never comes from the client and cannot be guessed.
  return writeImage(input, () => storeImage(image.filepath, image.size, image));
}

export function removeRecipeImage(input: ImageWrite): Promise<Recipe> {
  return writeImage(input, null);
}
