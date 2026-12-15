import type { z } from 'zod';
import type { EntityName, SyncedResource } from '@despensa/shared';
import { IDEMPOTENCY_HEADER } from '@despensa/shared';
import { baseVersionSchema, deleteQuerySchema, uidSchema } from '@despensa/validation';
import type { ApiError } from '../utils/api-error';
import { badRequest, notFound, validationError, versionConflict } from '../utils/api-error';
import { requestBody, requireUser, type Ctx } from '../utils/context';
import { parseOrThrow, zodIssuesToDetails } from '../utils/validate';
import { lockSyncState, nextChangeSeq, type SqlExecutor } from './sync-state';

/** Row of a synced content type as strapi.db.query returns it. */
export interface SyncedRow {
  id: number;
  uid: string;
  version: number;
  /** bigint column: the driver returns it as a string. */
  changeSeq: string | number;
  lastOpId: string | null;
  deletedAt: string | Date | null;
  updatedAt: string | Date;
  owner?: { id: number } | null;
  [attribute: string]: unknown;
}

export interface WriteContext<TData> {
  trx: SqlExecutor;
  ownerId: number;
  uid: string;
  data: TData;
  /** Current row when the write replaces an existing record. */
  existing: SyncedRow | null;
}

/** A PUT answered without writing anything (see `SyncedEntity.resolve`). */
export interface WriteResolution {
  /** Goes out as `data`. */
  record: unknown;
  /** Goes out as `meta`. */
  meta: Record<string, unknown>;
}

export interface SaveContext<TData, TPrepared> {
  trx: SqlExecutor;
  ownerId: number;
  /** Idempotency key of the write, for rows written along with the record. */
  opId: string;
  /** Row just created or updated, without the entity's populate. */
  row: SyncedRow;
  data: TData;
  prepared: TPrepared;
}

export interface DeleteContext {
  trx: SqlExecutor;
  ownerId: number;
  /** Idempotency key of the delete. */
  opId: string;
  /** The record as it was before the delete. */
  row: SyncedRow;
}

/**
 * Everything the sync foundation needs to know about an entity. Adding a new
 * synced entity means writing one of these and listing it in ./entities.
 */
export interface SyncedEntity<
  TSchema extends z.ZodType = z.ZodType,
  TRecord extends SyncedResource = SyncedResource,
  TPrepared = void,
> {
  /** Name in the change feed. */
  entity: EntityName;
  /** Strapi content type uid; it must have the common fields of docs/DATABASE.md §3. */
  contentType: string;
  /** Schema of `data` in the PUT body. */
  dataSchema: TSchema;
  /** Relations and components to load with the row, if serialize needs them. */
  populate?: Record<string, unknown>;
  /**
   * Maps validated data to content type attributes. Must not set the common
   * fields. `prepared` is whatever `beforeWrite` returned.
   */
  toAttributes(data: z.output<TSchema>, prepared: TPrepared): Record<string, unknown>;
  /** Public representation as its owner sees it. Use `commonFields` for the shared part. */
  serialize(row: SyncedRow): TRecord;
  /**
   * Loads onto rows what `serialize` needs and `populate` cannot express (the
   * members of a shared list). Runs on every batch of rows read for the feed
   * and on the row `findByUid` returns; a fixed number of queries per batch.
   */
  hydrate?(rows: SyncedRow[]): Promise<void>;
  /**
   * What a PUT answers when it is more than the feed record (a shopping list
   * answers with its products). Runs inside the write transaction, on the
   * row read back whole. A conflict still carries `serialize(row)`.
   */
  serializeWrite?(row: SyncedRow): Promise<unknown>;
  /**
   * Error for a record that belongs to someone else. By default it is
   * indistinguishable from a missing one (404); an entity whose records can be
   * visible to others (public recipes) answers 403 for those.
   */
  foreignError?(row: SyncedRow): ApiError;
  /**
   * Lets a PUT be answered with something other than the entity's own record,
   * without writing (a custom ingredient whose name already exists in the
   * global catalog answers with the global entry). Runs inside the write
   * transaction after the ownership check and before every other one; return
   * null to go on with the normal write.
   */
  resolve?(context: WriteContext<z.output<TSchema>>): Promise<WriteResolution | null>;
  /**
   * Business rules that need the database (uniqueness, references). Runs
   * inside the write transaction with the user's lock held; throw an ApiError
   * to reject the write. What it returns reaches `toAttributes` and `afterSave`.
   */
  beforeWrite?(context: WriteContext<z.output<TSchema>>): Promise<TPrepared>;
  /**
   * Writes what the row itself does not hold (component rows). Runs inside
   * the write transaction right after the row was created or updated.
   */
  afterSave?(context: SaveContext<z.output<TSchema>, TPrepared>): Promise<void>;
  /** Rules for a soft delete (a record still in use). Throw an ApiError to reject it. */
  beforeDelete?(context: { trx: SqlExecutor; ownerId: number; row: SyncedRow }): Promise<void>;
  /**
   * Soft-deletes what hangs from the record (the shopping list of a plan).
   * Runs inside the delete transaction, after the record itself was deleted.
   */
  afterDelete?(context: DeleteContext): Promise<void>;
  /** Translates a constraint violation of this entity's own indexes. */
  translateConstraint?(constraint: string): ApiError | null;
}

export const toIso = (value: string | Date): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/** The fields every synced resource carries in responses. */
export function commonFields(row: SyncedRow): SyncedResource {
  return {
    uid: row.uid,
    version: row.version,
    updatedAt: toIso(row.updatedAt),
    deletedAt: row.deletedAt ? toIso(row.deletedAt) : null,
  };
}

const UNIQUE_VIOLATION = '23505';

function constraintOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === UNIQUE_VIOLATION && typeof constraint === 'string' ? constraint : null;
}

/** The entity's populate, always with the owner id the ownership checks need. */
export function populateOf(entity: Pick<SyncedEntity, 'populate'>): Record<string, unknown> {
  return { owner: { select: ['id'] }, ...entity.populate };
}

export async function findByUid(
  entity: Pick<SyncedEntity, 'contentType' | 'populate' | 'hydrate'>,
  uid: string,
): Promise<SyncedRow | null> {
  const row: SyncedRow | null = await strapi.db.query(entity.contentType).findOne({
    where: { uid },
    populate: populateOf(entity),
  });
  if (row) await entity.hydrate?.([row]);
  return row;
}

const foreignErrorOf = (
  entity: { foreignError?: (row: SyncedRow) => ApiError },
  row: SyncedRow,
): ApiError => entity.foreignError?.(row) ?? notFound();

export interface WriteInput<TData> {
  ownerId: number;
  uid: string;
  opId: string;
  baseVersion: number;
  /** Already validated with the entity's dataSchema. */
  data: TData;
}

export interface WriteResult<TRecord> {
  created: boolean;
  /** The entity's record, or what `SyncedEntity.resolve` answered instead. */
  record: TRecord | unknown;
  /** Only when the write was resolved to something else. */
  meta?: Record<string, unknown>;
}

async function runWrite<TSchema extends z.ZodType, TRecord extends SyncedResource, TPrepared>(
  entity: SyncedEntity<TSchema, TRecord, TPrepared>,
  input: WriteInput<z.output<TSchema>>,
): Promise<WriteResult<TRecord>> {
  const { ownerId, uid, opId, baseVersion, data } = input;
  const query = strapi.db.query(entity.contentType);
  const populate = populateOf(entity);

  return strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);

    const existing = await findByUid(entity, uid);

    // Someone else's record is indistinguishable from a missing one, unless
    // the entity says otherwise.
    if (existing && existing.owner?.id !== ownerId) throw foreignErrorOf(entity, existing);

    const resolution = await entity.resolve?.({ trx, ownerId, uid, data, existing });
    if (resolution) return { created: false, record: resolution.record, meta: resolution.meta };

    const answer = async (row: SyncedRow): Promise<TRecord | unknown> =>
      entity.serializeWrite ? entity.serializeWrite(row) : entity.serialize(row);

    /** Writes the entity's own extra rows and reads the result back whole. */
    const finish = async (row: SyncedRow, prepared: TPrepared): Promise<TRecord | unknown> => {
      if (!entity.afterSave) return answer(row);
      await entity.afterSave({ trx, ownerId, opId, row, data, prepared });
      const whole: SyncedRow | null = await query.findOne({ where: { id: row.id }, populate });
      if (!whole) throw new Error(`${entity.entity} ${uid} disappeared inside its own write`);
      return answer(whole);
    };

    if (!existing) {
      // The client believes the record exists (baseVersion > 0) but it does not.
      if (baseVersion !== 0) throw notFound();

      const prepared = (await entity.beforeWrite?.({
        trx,
        ownerId,
        uid,
        data,
        existing: null,
      })) as TPrepared;
      const changeSeq = await nextChangeSeq(trx, ownerId);
      const created: SyncedRow = await query.create({
        data: {
          ...entity.toAttributes(data, prepared),
          uid,
          owner: ownerId,
          version: 1,
          changeSeq,
          lastOpId: opId,
          deletedAt: null,
          publishedAt: new Date(),
        },
        populate,
      });
      return { created: true, record: await finish(created, prepared) };
    }

    // Retry of the operation that produced the current state: no changes.
    if (existing.lastOpId === opId) {
      return { created: false, record: await answer(existing) };
    }

    if (existing.deletedAt || existing.version !== baseVersion) {
      throw versionConflict(entity.serialize(existing));
    }

    const prepared = (await entity.beforeWrite?.({
      trx,
      ownerId,
      uid,
      data,
      existing,
    })) as TPrepared;
    const changeSeq = await nextChangeSeq(trx, ownerId);
    const updated: SyncedRow = await query.update({
      where: { id: existing.id },
      data: {
        ...entity.toAttributes(data, prepared),
        version: existing.version + 1,
        changeSeq,
        lastOpId: opId,
      },
      populate,
    });
    return { created: false, record: await finish(updated, prepared) };
  });
}

/**
 * Idempotent create-or-replace of docs/API_SPECIFICATION.md §1 ("Escrituras
 * idempotentes"). One transaction: user lock, checks, sequence, write.
 */
export async function writeSyncedResource<
  TSchema extends z.ZodType,
  TRecord extends SyncedResource,
  TPrepared = void,
>(
  entity: SyncedEntity<TSchema, TRecord, TPrepared>,
  input: WriteInput<z.output<TSchema>>,
): Promise<WriteResult<TRecord>> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await runWrite(entity, input);
    } catch (error) {
      const constraint = constraintOf(error);
      if (!constraint) throw error;

      const translated = entity.translateConstraint?.(constraint);
      if (translated) throw translated;

      // Any other unique violation is the `uid` index: another user created
      // the same uid at the same time (writes of one user are serialized).
      // Running again finds that row and answers 404.
      if (attempt === 0) continue;
      throw error;
    }
  }
}

export interface DeleteInput {
  ownerId: number;
  uid: string;
  opId: string;
  baseVersion: number;
}

/** Soft delete. Deleting an already deleted record is a no-op. */
export async function deleteSyncedResource(
  entity: Pick<
    SyncedEntity,
    | 'contentType'
    | 'populate'
    | 'hydrate'
    | 'serialize'
    | 'foreignError'
    | 'beforeDelete'
    | 'afterDelete'
  >,
  input: DeleteInput,
): Promise<void> {
  const { ownerId, uid, opId, baseVersion } = input;

  await strapi.db.transaction(async ({ trx }: { trx: SqlExecutor }) => {
    await lockSyncState(trx, ownerId);

    const existing = await findByUid(entity, uid);
    if (!existing) throw notFound();
    if (existing.owner?.id !== ownerId) throw foreignErrorOf(entity, existing);
    if (existing.deletedAt) return;
    if (existing.version !== baseVersion) throw versionConflict(entity.serialize(existing));

    await entity.beforeDelete?.({ trx, ownerId, row: existing });
    const changeSeq = await nextChangeSeq(trx, ownerId);
    await strapi.db.query(entity.contentType).update({
      where: { id: existing.id },
      data: {
        version: existing.version + 1,
        changeSeq,
        lastOpId: opId,
        deletedAt: new Date(),
      },
    });
    await entity.afterDelete?.({ trx, ownerId, opId, row: existing });
  });
}

export function readUid(ctx: Ctx): string {
  const result = uidSchema.safeParse((ctx.params as { uid?: unknown }).uid);
  // A malformed uid cannot match any record.
  if (!result.success) throw notFound();
  return result.data;
}

export function readOpId(ctx: Ctx): string {
  const header = ctx.get(IDEMPOTENCY_HEADER);
  const result = uidSchema.safeParse(header);
  if (!result.success) {
    throw badRequest(`Falta la cabecera ${IDEMPOTENCY_HEADER} o no es un UUID.`);
  }
  return result.data;
}

/** The Idempotency-Key of a write that does not require one: null when absent, 400 when malformed. */
export function readOptionalOpId(ctx: Ctx): string | null {
  const header = ctx.get(IDEMPOTENCY_HEADER);
  if (header === '') return null;
  return readOpId(ctx);
}

/**
 * Validates the body of a PUT: `{ baseVersion, data }`. Field errors of `data`
 * are reported with paths relative to it (`name`, `ingredients.0.quantity`).
 */
function readEnvelope<TSchema extends z.ZodType>(
  ctx: Ctx,
  dataSchema: TSchema,
): { baseVersion: number; data: z.output<TSchema> } {
  const raw = requestBody(ctx);
  const body = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;

  const baseVersion = baseVersionSchema.safeParse(body.baseVersion);
  if (typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) {
    throw validationError([
      ...(baseVersion.success ? [] : zodIssuesToDetails(baseVersion.error, 'baseVersion')),
      { path: 'data', message: 'Faltan los datos del recurso.' },
    ]);
  }

  const data = dataSchema.safeParse(body.data);
  if (!baseVersion.success || !data.success) {
    throw validationError([
      ...(baseVersion.success ? [] : zodIssuesToDetails(baseVersion.error, 'baseVersion')),
      ...(data.success ? [] : zodIssuesToDetails(data.error)),
    ]);
  }
  return { baseVersion: baseVersion.data, data: data.data };
}

/**
 * Controller actions for `PUT /<path>/:uid` and `DELETE /<path>/:uid`.
 * The owner always comes from the JWT.
 */
export function createSyncedController<
  TSchema extends z.ZodType,
  TRecord extends SyncedResource,
  TPrepared = void,
>(entity: SyncedEntity<TSchema, TRecord, TPrepared>) {
  return {
    async put(ctx: Ctx): Promise<void> {
      const user = requireUser(ctx);
      const uid = readUid(ctx);
      const opId = readOpId(ctx);

      const { baseVersion, data } = readEnvelope(ctx, entity.dataSchema);

      const result = await writeSyncedResource(entity, {
        ownerId: user.id,
        uid,
        opId,
        baseVersion,
        data,
      });

      ctx.status = result.created ? 201 : 200;
      ctx.body = result.meta ? { data: result.record, meta: result.meta } : { data: result.record };
    },

    async remove(ctx: Ctx): Promise<void> {
      const user = requireUser(ctx);
      const uid = readUid(ctx);
      const opId = readOpId(ctx);
      const { baseVersion } = parseOrThrow(deleteQuerySchema, ctx.query);

      await deleteSyncedResource(entity, { ownerId: user.id, uid, opId, baseVersion });

      ctx.status = 204;
      ctx.body = null;
    },
  };
}
