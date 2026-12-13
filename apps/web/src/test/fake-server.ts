import {
  CATALOG_SEED_VERSION,
  INGREDIENT_SEED,
  MEAL_TYPE_SEED,
  UNIT_SEED,
  EMPTY_RECIPE_FILTERS,
  createRecipeMatcher,
  normalizeName,
  type RecipeCost,
  type RecipeDifficulty,
  type SyncChange,
  type SyncedResource,
} from '@despensa/shared';
import type { Catalog, PlanMeal, PublicRecipeSummary, Recipe } from '@despensa/types';
import {
  planDataSchema,
  publicRecipesQuerySchema,
  savedRecipesCheckSchema,
  shoppingListItemCheckSchema,
  shoppingListWriteSchema,
} from '@despensa/validation';

export interface RecordedCall {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
  credentials: RequestCredentials | undefined;
}

type Hook = (call: RecordedCall, proceed: () => Response) => Response | Promise<Response>;

type FakeEntity =
  | 'store'
  | 'ingredient'
  | 'unit'
  | 'recipe'
  | 'saved-recipe'
  | 'pantry-plan'
  | 'shopping-list'
  | 'shopping-list-item';

const ENTITY_BY_PATH: Record<
  string,
  Exclude<FakeEntity, 'shopping-list' | 'shopping-list-item'>
> = {
  stores: 'store',
  ingredients: 'ingredient',
  units: 'unit',
  recipes: 'recipe',
  'saved-recipes': 'saved-recipe',
  'pantry-plans': 'pantry-plan',
};

/** A public recipe of another user: not in the tester's feed, only reachable by uid or search. */
interface ForeignRecipe {
  recipe: Recipe;
  /** False once its author deleted it or made it private. */
  visible: boolean;
}

/** Stable pseudo-random key of a recipe for a seed. */
function seededRank(seed: string, uid: string): number {
  let hash = 2166136261;
  for (const char of `${seed}:${uid}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
}

interface StoredRecord {
  entity: FakeEntity;
  uid: string;
  version: number;
  changeSeq: number;
  lastOpId: string | null;
  deletedAt: string | null;
  data: Record<string, unknown>;
  /** Recipes only: the uploaded picture. */
  image?: { url: string; thumbnailUrl: string; width: number; height: number } | null;
  /** Idempotency keys of the image writes already applied. */
  imageOpIds?: Set<string>;
}

interface RecipeLine {
  ingredientUid: string;
  quantity: unknown;
  unitUid: string;
  storeUid: string | null;
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  details?: unknown,
  headers?: Record<string, string>,
): Response {
  return json(status, { error: { status, code, message, details } }, headers);
}

/**
 * In-memory stand-in for the API, only for unit tests of the client-side sync
 * (TESTING_STRATEGY §4). It implements the documented contract for stores,
 * custom ingredients and units, recipes and their picture, saved recipes,
 * pantry plans, shopping lists and the public search: idempotent PUT/DELETE, the global
 * catalog, the change feed and token refresh. Recipes of other users are added with
 * `publishForeign`.
 */
export function createFakeServer(options: { catalog?: Catalog } = {}) {
  let catalog: Catalog = options.catalog ?? {
    catalogVersion: CATALOG_SEED_VERSION,
    mealTypes: [...MEAL_TYPE_SEED],
    units: [...UNIT_SEED],
    ingredients: INGREDIENT_SEED.map((item) => ({ ...item, synonyms: [...item.synonyms] })),
  };
  let imageCounter = 0;
  const records = new Map<string, StoredRecord>();
  const foreign = new Map<string, ForeignRecipe>();
  let foreignCounter = 0;
  const calls: RecordedCall[] = [];
  let seq = 0;
  let tokenCounter = 1;
  let validToken = 'token-1';
  let refreshAllowed = true;
  let hook: Hook | null = null;

  const live = (uid: unknown, entity: FakeEntity): StoredRecord | undefined => {
    const record = typeof uid === 'string' ? records.get(uid) : undefined;
    return record && record.entity === entity && !record.deletedAt ? record : undefined;
  };

  const visibleForeign = (uid: unknown): ForeignRecipe | undefined => {
    const found = typeof uid === 'string' ? foreign.get(uid) : undefined;
    return found?.visible ? found : undefined;
  };

  const isSavedByTester = (recipeUid: string): boolean =>
    [...records.values()].some(
      (record) =>
        record.entity === 'saved-recipe' &&
        !record.deletedAt &&
        record.data.recipeUid === recipeUid,
    );

  const foreignRecipe = (entry: ForeignRecipe): Recipe => ({
    ...entry.recipe,
    isOwner: false,
    isSaved: isSavedByTester(entry.recipe.uid),
  });

  const globalMatch = (entity: 'ingredient' | 'unit', name: string) => {
    const wanted = normalizeName(name);
    if (entity === 'ingredient') {
      return catalog.ingredients.find(
        (item) => normalizeName(item.name) === wanted || item.synonyms.includes(wanted),
      );
    }
    return catalog.units.find(
      (item) =>
        normalizeName(item.name) === wanted ||
        normalizeName(item.namePlural) === wanted ||
        (item.abbreviation !== null && normalizeName(item.abbreviation) === wanted),
    );
  };

  const serialize = (record: StoredRecord): SyncedResource & Record<string, unknown> => {
    const base = {
      uid: record.uid,
      version: record.version,
      updatedAt: `2026-12-07T10:00:${String(record.changeSeq % 60).padStart(2, '0')}.000Z`,
      deletedAt: record.deletedAt,
    };
    if (record.entity !== 'recipe') return { ...base, ...record.data };
    const lines = (record.data.ingredients ?? []) as RecipeLine[];
    return {
      ...base,
      ...record.data,
      ingredients: lines.map((line) => {
        const ingredient =
          catalog.ingredients.find((item) => item.uid === line.ingredientUid) ??
          records.get(line.ingredientUid)?.data;
        const unit =
          catalog.units.find((item) => item.uid === line.unitUid) ??
          records.get(line.unitUid)?.data;
        const store = line.storeUid ? records.get(line.storeUid)?.data : undefined;
        return {
          ...line,
          ingredientName: ingredient?.name ?? '',
          unitName: unit?.name ?? '',
          unitNamePlural: (unit as { namePlural?: string | null } | undefined)?.namePlural ?? null,
          storeName: store?.name ?? null,
        };
      }),
      image: record.image ?? null,
      owner: { username: 'tester' },
      isOwner: true,
      isSaved: false,
    };
  };

  /** Checks what a write carries; returns the content to store or the refusal. */
  const validate = (
    // Shopping lists and their products have routes of their own.
    entity: Exclude<FakeEntity, 'shopping-list' | 'shopping-list-item'>,
    uid: string,
    data: Record<string, unknown>,
  ):
    | { data: Record<string, unknown> }
    | { error: Response }
    | { global: Record<string, unknown> } => {
    if (entity === 'pantry-plan') {
      const parsed = planDataSchema.safeParse(data);
      if (!parsed.success) {
        return {
          error: errorResponse(
            422,
            'VALIDATION_ERROR',
            'Revisa los datos del plan.',
            parsed.error.issues.map((issue) => ({
              path: issue.path.join('.'),
              message: issue.message,
            })),
          ),
        };
      }
      const slot = (meal: { date: string; mealType: string }) => `${meal.date}|${meal.mealType}`;
      const stored = new Map(
        ((live(uid, 'pantry-plan')?.data.meals ?? []) as PlanMeal[]).map((meal) => [
          slot(meal),
          meal,
        ]),
      );
      const missing: Array<{ path: string; message: string }> = [];
      const meals = parsed.data.meals.map((meal, index): PlanMeal => {
        if (meal.recipeUid === null) return { ...meal, recipeName: null };
        const before = stored.get(slot(meal));
        const own = live(meal.recipeUid, 'recipe');
        const saved = isSavedByTester(meal.recipeUid) ? visibleForeign(meal.recipeUid) : undefined;
        const name = own ? String(own.data.name) : saved?.recipe.name;
        if (name !== undefined) return { ...meal, recipeName: name };
        // A slot that did not change is accepted even if its recipe is gone.
        if (before?.recipeUid === meal.recipeUid) return { ...meal, recipeName: before.recipeName };
        missing.push({
          path: `meals.${index}.recipeUid`,
          message: 'Esta receta ya no está disponible.',
        });
        return { ...meal, recipeName: null };
      });
      if (missing.length > 0) {
        return {
          error: errorResponse(
            422,
            'REFERENCE_NOT_FOUND',
            'Esta receta ya no está disponible.',
            missing,
          ),
        };
      }
      return { data: { ...parsed.data, meals } };
    }
    if (entity === 'saved-recipe') {
      if (live(data.recipeUid, 'recipe')) {
        return {
          error: errorResponse(422, 'VALIDATION_ERROR', 'No puedes guardar una receta tuya.', [
            { path: 'recipeUid', message: 'No puedes guardar una receta tuya.' },
          ]),
        };
      }
      if (!visibleForeign(data.recipeUid)) {
        return { error: errorResponse(404, 'NOT_FOUND', 'No existe.') };
      }
      return { data: { recipeUid: data.recipeUid } };
    }
    if (entity !== 'recipe') {
      if (typeof data.name !== 'string' || data.name.trim() === '') {
        return {
          error: errorResponse(422, 'VALIDATION_ERROR', 'Escribe el nombre.', [
            { path: 'name', message: 'Escribe el nombre.' },
          ]),
        };
      }
      if (entity !== 'store') {
        const global = globalMatch(entity, data.name);
        if (global) return { global: { ...global, scope: 'global' } };
      }
      const wanted = normalizeName(data.name);
      const duplicate = [...records.values()].some(
        (record) =>
          record.entity === entity &&
          record.uid !== uid &&
          !record.deletedAt &&
          normalizeName(String(record.data.name)) === wanted,
      );
      if (duplicate) {
        const what =
          entity === 'store' ? 'una tienda' : entity === 'unit' ? 'una unidad' : 'un ingrediente';
        return { error: errorResponse(409, 'DUPLICATE', `Ya tienes ${what} con ese nombre.`) };
      }
      if (entity === 'store') {
        return { data: { name: data.name, description: data.description ?? null } };
      }
      if (entity === 'unit') {
        return {
          data: {
            name: data.name,
            namePlural: data.namePlural ?? null,
            abbreviation: null,
            dimension: 'other',
            baseFactor: null,
            scope: 'custom',
          },
        };
      }
      return { data: { name: data.name, synonyms: [], scope: 'custom' } };
    }

    if (typeof data.name !== 'string' || data.name.trim() === '') {
      return {
        error: errorResponse(422, 'VALIDATION_ERROR', 'Escribe el nombre de la receta.', [
          { path: 'name', message: 'Escribe el nombre de la receta.' },
        ]),
      };
    }
    const missing: Array<{ path: string; message: string }> = [];
    ((data.ingredients ?? []) as RecipeLine[]).forEach((line, index) => {
      const ingredient =
        catalog.ingredients.some((item) => item.uid === line.ingredientUid) ||
        live(line.ingredientUid, 'ingredient');
      const unit =
        catalog.units.some((item) => item.uid === line.unitUid) || live(line.unitUid, 'unit');
      if (!ingredient) {
        missing.push({ path: `ingredients.${index}.ingredientUid`, message: 'No existe.' });
      }
      if (!unit) missing.push({ path: `ingredients.${index}.unitUid`, message: 'No existe.' });
      if (line.storeUid && !live(line.storeUid, 'store')) {
        missing.push({ path: `ingredients.${index}.storeUid`, message: 'No existe.' });
      }
    });
    if (missing.length > 0) {
      return {
        error: errorResponse(
          422,
          'REFERENCE_NOT_FOUND',
          'La receta usa algo que ya no existe.',
          missing,
        ),
      };
    }
    return { data };
  };

  const inUse = (entity: FakeEntity, uid: string): boolean => {
    if (entity !== 'ingredient' && entity !== 'unit') return false;
    return [...records.values()].some(
      (record) =>
        record.entity === 'recipe' &&
        !record.deletedAt &&
        ((record.data.ingredients ?? []) as RecipeLine[]).some(
          (line) => line.ingredientUid === uid || line.unitUid === uid,
        ),
    );
  };

  const handleImage = (call: RecordedCall, uid: string): Response => {
    const recipe = live(uid, 'recipe');
    if (!recipe) return errorResponse(404, 'NOT_FOUND', 'No existe.');
    const opId = call.headers.get('Idempotency-Key') ?? '';
    recipe.imageOpIds ??= new Set();
    if (recipe.imageOpIds.has(opId)) return json(200, { data: serialize(recipe) });

    if (call.method === 'PUT') {
      const file = (call.body as { file?: unknown } | undefined)?.file;
      if (!(file instanceof Blob)) {
        return errorResponse(400, 'BAD_REQUEST', 'Falta el archivo.');
      }
      if (!IMAGE_TYPES.includes(file.type)) {
        return errorResponse(415, 'UNSUPPORTED_MEDIA_TYPE', 'Usa una imagen JPG, PNG o WebP.');
      }
      if (file.size > MAX_IMAGE_BYTES) {
        return errorResponse(413, 'FILE_TOO_LARGE', 'La imagen pesa más de 5 MB.');
      }
      imageCounter += 1;
      const extension = file.type.split('/')[1] ?? 'jpg';
      recipe.image = {
        url: `/uploads/recipe-${imageCounter}.${extension}`,
        thumbnailUrl: `/uploads/thumbnail_recipe-${imageCounter}.${extension}`,
        width: 1600,
        height: 1200,
      };
    } else if (call.method === 'DELETE') {
      recipe.image = null;
    } else {
      return errorResponse(400, 'BAD_REQUEST', 'Petición no soportada.');
    }
    seq += 1;
    recipe.version += 1;
    recipe.changeSeq = seq;
    recipe.imageOpIds.add(opId);
    return json(200, { data: serialize(recipe) });
  };

  const handlePublicSearch = (call: RecordedCall): Response => {
    const parsed = publicRecipesQuerySchema.safeParse(Object.fromEntries(call.query.entries()));
    if (!parsed.success) {
      return errorResponse(
        422,
        'VALIDATION_ERROR',
        'Revisa los filtros.',
        parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      );
    }
    const query = parsed.data;
    const own = [...records.values()]
      .filter(
        (record) =>
          record.entity === 'recipe' && !record.deletedAt && record.data.visibility === 'public',
      )
      .map((record) => serialize(record) as unknown as Recipe);
    const others = [...foreign.values()].filter((entry) => entry.visible).map(foreignRecipe);

    const matches = createRecipeMatcher({
      ...EMPTY_RECIPE_FILTERS,
      name: query.q ?? '',
      mealTypes: query.mealTypes,
      servingsMin: query.servingsMin ?? null,
      servingsMax: query.servingsMax ?? null,
      durationMin: query.durationMin ?? null,
      durationMax: query.durationMax ?? null,
      difficulties: query.difficulty as RecipeDifficulty[],
      costs: query.cost as RecipeCost[],
    });
    const narrowed =
      query.q !== undefined ||
      query.mealTypes.length > 0 ||
      query.servingsMin !== undefined ||
      query.servingsMax !== undefined ||
      query.durationMin !== undefined ||
      query.durationMax !== undefined ||
      query.difficulty.length > 0 ||
      query.cost.length > 0;
    const found = [...own, ...others].filter(matches);
    if (narrowed || query.seed === undefined) {
      found.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } else {
      const seed = query.seed;
      found.sort((a, b) => seededRank(seed, a.uid) - seededRank(seed, b.uid));
    }

    const start = (query.page - 1) * query.pageSize;
    const data: PublicRecipeSummary[] = found
      .slice(start, start + query.pageSize)
      .map((recipe) => ({
        uid: recipe.uid,
        version: recipe.version,
        name: recipe.name,
        mealTypes: recipe.mealTypes,
        servings: recipe.servings,
        durationMinutes: recipe.durationMinutes,
        difficulty: recipe.difficulty,
        cost: recipe.cost,
        image: recipe.image,
        owner: recipe.owner,
        isOwner: recipe.isOwner,
        isSaved: recipe.isSaved,
      }));
    return json(200, {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total: found.length,
        hasMore: start + data.length < found.length,
      },
    });
  };

  const handleCheck = (call: RecordedCall): Response => {
    const parsed = savedRecipesCheckSchema.safeParse(call.body);
    if (!parsed.success) {
      return errorResponse(422, 'VALIDATION_ERROR', 'Revisa la consulta.');
    }
    const updated: Recipe[] = [];
    const unavailable: string[] = [];
    for (const item of parsed.data.items) {
      const entry = visibleForeign(item.recipeUid);
      if (!entry) unavailable.push(item.recipeUid);
      else if (entry.recipe.version !== item.version) updated.push(foreignRecipe(entry));
    }
    return json(200, { data: { updated, unavailable } });
  };

  const issues = (error: { issues: Array<{ path: PropertyKey[]; message: string }> }) =>
    error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));

  const itemsOfList = (listUid: string): StoredRecord[] =>
    [...records.values()]
      .filter(
        (record) =>
          record.entity === 'shopping-list-item' &&
          !record.deletedAt &&
          record.data.listUid === listUid,
      )
      .sort((a, b) => Number(a.data.sortOrder) - Number(b.data.sortOrder));

  /** A list as its PUT answers (and as a 409 reports it): the header with its products. */
  const listWithItems = (list: StoredRecord) => ({
    ...serialize(list),
    items: itemsOfList(list.uid).map(serialize),
  });

  const markTime = (value: unknown): number =>
    typeof value === 'string' ? Date.parse(value) : Number.NEGATIVE_INFINITY;

  const refusal = (code: string, path: string, message: string) =>
    errorResponse(422, code, message, [{ path, message }]);

  /** PUT /shopping-lists/:uid (API_SPECIFICATION §7): creates the list or replaces its products. */
  const handleShoppingList = (call: RecordedCall, uid: string): Response => {
    if (call.method !== 'PUT') return errorResponse(404, 'NOT_FOUND', 'No existe.');
    const opId = call.headers.get('Idempotency-Key');
    if (!opId) return errorResponse(400, 'BAD_REQUEST', 'Falta Idempotency-Key.');
    const found = records.get(uid);
    const existing = found?.entity === 'shopping-list' ? found : undefined;
    if (existing && existing.lastOpId === opId) return json(200, { data: listWithItems(existing) });

    const parsed = shoppingListWriteSchema.safeParse(call.body);
    if (!parsed.success) {
      return errorResponse(422, 'VALIDATION_ERROR', 'Revisa la lista.', issues(parsed.error));
    }
    const { baseVersion, data } = parsed.data;
    const plan = live(data.planUid, 'pantry-plan');
    if (!plan) return refusal('REFERENCE_NOT_FOUND', 'planUid', 'Ese plan no existe.');
    if (existing && existing.data.planUid !== data.planUid) {
      return refusal('VALIDATION_ERROR', 'planUid', 'Una lista no cambia de plan.');
    }
    const planned = new Set(
      ((plan.data.meals ?? []) as PlanMeal[]).flatMap((meal) => meal.recipeUid ?? []),
    );
    const strangers = data.items.flatMap((item, index) =>
      item.sources.flatMap((source, at) =>
        planned.has(source.recipeUid)
          ? []
          : [
              {
                path: `items.${index}.sources.${at}.recipeUid`,
                message: 'Esa receta no está en el plan.',
              },
            ],
      ),
    );
    if (strangers.length > 0) {
      return errorResponse(422, 'REFERENCE_NOT_FOUND', 'Esa receta no está en el plan.', strangers);
    }
    const foreignItem = data.items.findIndex((item) => {
      const known = records.get(item.uid);
      return (
        known !== undefined && (known.entity !== 'shopping-list-item' || known.data.listUid !== uid)
      );
    });
    if (foreignItem !== -1) {
      return refusal('VALIDATION_ERROR', `items.${foreignItem}.uid`, 'Ese producto no es de aquí.');
    }

    if (!existing) {
      // One live list per plan: the one that exists is the answer, nothing is written.
      const already = [...records.values()].find(
        (record) =>
          record.entity === 'shopping-list' &&
          !record.deletedAt &&
          record.data.planUid === data.planUid,
      );
      if (already) {
        return json(200, {
          data: listWithItems(already),
          meta: { resolvedTo: 'existing', existingUid: already.uid },
        });
      }
      if (baseVersion !== 0) return errorResponse(404, 'NOT_FOUND', 'No existe.');
    }
    if (existing && (existing.deletedAt || existing.version !== baseVersion)) {
      // Only the header: the products travel in the feed.
      return errorResponse(409, 'VERSION_CONFLICT', 'El registro cambió en otro dispositivo.', {
        current: serialize(existing),
      });
    }

    seq += 1;
    const list: StoredRecord = existing ?? {
      entity: 'shopping-list',
      uid,
      version: 0,
      changeSeq: seq,
      lastOpId: opId,
      deletedAt: null,
      data: {},
    };
    list.version += 1;
    list.changeSeq = seq;
    list.lastOpId = opId;
    list.data = { planUid: data.planUid, generatedAt: data.generatedAt };
    records.set(uid, list);

    const kept = new Set(data.items.map((item) => item.uid));
    for (const item of itemsOfList(uid)) {
      if (kept.has(item.uid)) continue;
      seq += 1;
      item.version += 1;
      item.changeSeq = seq;
      item.deletedAt = '2026-12-07T18:00:00.000Z';
    }
    for (const item of data.items) {
      const { uid: itemUid, ...content } = item;
      const before = records.get(itemUid);
      // The mark sent only counts when it is strictly newer than the stored
      // one; a product sent without a date keeps the stored mark.
      const sentWins =
        !before ||
        (item.checkedAt !== null &&
          (before.data.checkedAt == null ||
            markTime(item.checkedAt) > markTime(before.data.checkedAt)));
      const mark = sentWins
        ? { checked: item.checked, checkedAt: item.checkedAt }
        : { checked: before.data.checked, checkedAt: before.data.checkedAt };
      const next = { ...content, ...mark, listUid: uid };
      // A product that comes exactly as it is stored is not touched.
      if (before && !before.deletedAt && JSON.stringify(before.data) === JSON.stringify(next)) {
        continue;
      }
      seq += 1;
      records.set(itemUid, {
        entity: 'shopping-list-item',
        uid: itemUid,
        version: (before?.version ?? 0) + 1,
        changeSeq: seq,
        lastOpId: before?.lastOpId ?? null,
        deletedAt: null,
        data: next,
      });
    }
    return json(existing ? 200 : 201, { data: listWithItems(list) });
  };

  /** PATCH /shopping-list-items/:uid: no base version, the latest `checkedAt` wins. */
  const handleShoppingItem = (call: RecordedCall, uid: string): Response => {
    if (call.method !== 'PATCH') return errorResponse(404, 'NOT_FOUND', 'No existe.');
    if (!call.headers.get('Idempotency-Key')) {
      return errorResponse(400, 'BAD_REQUEST', 'Falta Idempotency-Key.');
    }
    const item = live(uid, 'shopping-list-item');
    if (!item) return errorResponse(404, 'NOT_FOUND', 'No existe.');
    const parsed = shoppingListItemCheckSchema.safeParse(call.body);
    if (!parsed.success) {
      return errorResponse(422, 'VALIDATION_ERROR', 'Revisa la marca.', issues(parsed.error));
    }
    const { checked, checkedAt } = parsed.data.data;
    // Strictly newer, which also makes a repeated operation change nothing.
    if (item.data.checkedAt == null || markTime(checkedAt) > markTime(item.data.checkedAt)) {
      seq += 1;
      item.version += 1;
      item.changeSeq = seq;
      item.data = { ...item.data, checked, checkedAt };
    }
    return json(200, { data: serialize(item) });
  };

  /** Deleting a plan deletes its list and the products of that list. */
  const cascadePlanDeletion = (planUid: string) => {
    for (const list of [...records.values()]) {
      if (list.entity !== 'shopping-list' || list.deletedAt || list.data.planUid !== planUid)
        continue;
      for (const item of itemsOfList(list.uid)) {
        seq += 1;
        item.version += 1;
        item.changeSeq = seq;
        item.deletedAt = '2026-12-07T18:00:00.000Z';
      }
      seq += 1;
      list.version += 1;
      list.changeSeq = seq;
      list.deletedAt = '2026-12-07T18:00:00.000Z';
    }
  };

  const handle = (call: RecordedCall): Response => {
    if (call.method === 'POST' && call.path === '/auth/refresh') {
      if (!refreshAllowed) return errorResponse(401, 'UNAUTHENTICATED', 'Sesión inválida.');
      tokenCounter += 1;
      validToken = `token-${tokenCounter}`;
      return json(200, { jwt: validToken });
    }

    if (call.headers.get('Authorization') !== `Bearer ${validToken}`) {
      return errorResponse(401, 'UNAUTHENTICATED', 'Token inválido o expirado.');
    }

    if (call.method === 'GET' && call.path === '/sync/changes') {
      const cursor = Number(call.query.get('cursor') ?? 0);
      const limit = Number(call.query.get('limit') ?? 200);
      const pending = [...records.values()]
        .filter((record) => record.changeSeq > cursor)
        .sort((a, b) => a.changeSeq - b.changeSeq);
      const page = pending.slice(0, limit);
      const changes: SyncChange[] = page.map((record) => ({
        entity: record.entity,
        uid: record.uid,
        changeSeq: record.changeSeq,
        version: record.version,
        deletedAt: record.deletedAt,
        record: record.deletedAt ? null : serialize(record),
      }));
      return json(200, {
        data: {
          changes,
          nextCursor: page.at(-1)?.changeSeq ?? cursor,
          hasMore: pending.length > page.length,
        },
      });
    }

    if (call.method === 'GET' && call.path === '/catalog') {
      const since = Number(call.query.get('since') ?? Number.NaN);
      if (since === catalog.catalogVersion) return new Response(null, { status: 304 });
      return json(200, { data: catalog });
    }

    if (call.method === 'GET' && call.path === '/recipes/public') return handlePublicSearch(call);
    if (call.method === 'POST' && call.path === '/saved-recipes/check') return handleCheck(call);

    const imageMatch = /^\/recipes\/([^/]+)\/image$/.exec(call.path);
    if (imageMatch?.[1]) return handleImage(call, decodeURIComponent(imageMatch[1]));

    const listMatch = /^\/shopping-lists\/([^/]+)$/.exec(call.path);
    if (listMatch?.[1]) return handleShoppingList(call, decodeURIComponent(listMatch[1]));
    const itemMatch = /^\/shopping-list-items\/([^/]+)$/.exec(call.path);
    if (itemMatch?.[1]) return handleShoppingItem(call, decodeURIComponent(itemMatch[1]));

    const match = /^\/(stores|ingredients|units|recipes|saved-recipes|pantry-plans)\/([^/]+)$/.exec(
      call.path,
    );
    const entity = match?.[1] ? ENTITY_BY_PATH[match[1]] : undefined;
    if (!match?.[2] || !entity) return errorResponse(404, 'NOT_FOUND', 'No existe.');
    const uid = decodeURIComponent(match[2]);
    const opId = call.headers.get('Idempotency-Key');
    const found = records.get(uid);
    const existing = found?.entity === entity ? found : undefined;

    if (call.method === 'GET') {
      const other = entity === 'recipe' ? visibleForeign(uid) : undefined;
      if (other) return json(200, { data: foreignRecipe(other) });
      if (!existing || existing.deletedAt) return errorResponse(404, 'NOT_FOUND', 'No existe.');
      return json(200, { data: serialize(existing) });
    }

    if (call.method === 'PUT') {
      const body = call.body as { baseVersion: number; data: Record<string, unknown> };
      if (existing && existing.lastOpId === opId) return json(200, { data: serialize(existing) });
      const checked = validate(entity, uid, body.data);
      if ('error' in checked) return checked.error;
      if ('global' in checked) {
        return json(200, {
          data: checked.global,
          meta: { resolvedTo: 'global', globalUid: checked.global.uid },
        });
      }
      if (!existing && entity === 'saved-recipe') {
        // Already saved (from another device): the existing link is the answer.
        const already = [...records.values()].find(
          (record) =>
            record.entity === 'saved-recipe' &&
            !record.deletedAt &&
            record.data.recipeUid === checked.data.recipeUid,
        );
        if (already) {
          return json(200, {
            data: serialize(already),
            meta: { resolvedTo: 'existing', existingUid: already.uid },
          });
        }
      }
      if (!existing) {
        if (body.baseVersion !== 0) return errorResponse(404, 'NOT_FOUND', 'No existe.');
        seq += 1;
        const created: StoredRecord = {
          entity,
          uid,
          version: 1,
          changeSeq: seq,
          lastOpId: opId,
          deletedAt: null,
          data: checked.data,
        };
        records.set(uid, created);
        return json(201, { data: serialize(created) });
      }
      if (existing.deletedAt || existing.version !== body.baseVersion) {
        return errorResponse(409, 'VERSION_CONFLICT', 'El registro cambió en otro dispositivo.', {
          current: serialize(existing),
        });
      }
      seq += 1;
      existing.version += 1;
      existing.changeSeq = seq;
      existing.lastOpId = opId;
      existing.data = checked.data;
      return json(200, { data: serialize(existing) });
    }

    if (call.method === 'DELETE') {
      if (!existing) return errorResponse(404, 'NOT_FOUND', 'No existe.');
      if (existing.deletedAt) return new Response(null, { status: 204 });
      if (existing.version !== Number(call.query.get('baseVersion'))) {
        return errorResponse(409, 'VERSION_CONFLICT', 'El registro cambió en otro dispositivo.', {
          current: serialize(existing),
        });
      }
      if (inUse(entity, uid)) {
        return errorResponse(409, 'IN_USE', 'Hay recetas que lo usan.');
      }
      seq += 1;
      existing.version += 1;
      existing.changeSeq = seq;
      existing.lastOpId = opId;
      existing.deletedAt = '2026-12-07T18:00:00.000Z';
      if (entity === 'pantry-plan') cascadePlanDeletion(uid);
      return new Response(null, { status: 204 });
    }

    return errorResponse(400, 'BAD_REQUEST', 'Petición no soportada.');
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const call: RecordedCall = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/api/, ''),
      query: url.searchParams,
      headers: new Headers(init?.headers),
      body:
        typeof init?.body === 'string'
          ? JSON.parse(init.body)
          : init?.body instanceof FormData
            ? Object.fromEntries(init.body.entries())
            : undefined,
      credentials: init?.credentials,
    };
    calls.push(call);
    const proceed = () => handle(call);
    return hook ? hook(call, proceed) : proceed();
  };

  return {
    fetch: fetchImpl,
    calls,
    /** Calls to resource endpoints (everything except token refresh). */
    callsTo: (method: string, pathPrefix: string) =>
      calls.filter((call) => call.method === method && call.path.startsWith(pathPrefix)),
    /** Intercepts requests; return `proceed()` to let the server answer normally. */
    intercept(next: Hook | null) {
      hook = next;
    },
    get validToken() {
      return validToken;
    },
    /** Makes the current access token invalid, as if it had expired. */
    expireAccessToken() {
      tokenCounter += 1;
      validToken = `token-${tokenCounter}`;
    },
    rejectRefresh() {
      refreshAllowed = false;
    },
    records,
    /** A change made "on another device": bypasses the client under test. */
    /** Replaces the global catalog, as a new release of it would. */
    setCatalog(next: Catalog) {
      catalog = next;
    },
    get catalog() {
      return catalog;
    },
    remoteUpsert(uid: string, data: Record<string, unknown>, entity: FakeEntity = 'store') {
      seq += 1;
      const existing = records.get(uid);
      records.set(uid, {
        ...existing,
        entity,
        uid,
        version: (existing?.version ?? 0) + 1,
        changeSeq: seq,
        lastOpId: 'another-device',
        deletedAt: null,
        data,
      });
    },
    /**
     * A public recipe of another user. Returns it as the API would serve it
     * to the tester.
     */
    publishForeign(overrides: Partial<Recipe> = {}): Recipe {
      foreignCounter += 1;
      const number = String(foreignCounter).padStart(12, '0');
      const recipe: Recipe = {
        uid: `f0000000-0000-4000-8000-${number}`,
        version: 1,
        updatedAt: '2026-12-08T09:00:00.000Z',
        deletedAt: null,
        name: `Receta ajena ${foreignCounter}`,
        visibility: 'public',
        servings: 4,
        mealTypes: ['comida'],
        durationMinutes: 30,
        difficulty: 'easy',
        cost: 'low',
        ingredients: [
          {
            ingredientUid: catalog.ingredients[0]?.uid ?? 'ingredient',
            ingredientName: catalog.ingredients[0]?.name ?? 'Ingrediente',
            quantity: { num: 1, den: 1, text: '1' },
            unitUid: catalog.units[0]?.uid ?? 'unit',
            unitName: catalog.units[0]?.name ?? 'Pieza',
            unitNamePlural: catalog.units[0]?.namePlural ?? null,
            storeUid: null,
            storeName: null,
          },
        ],
        steps: [{ text: 'Mezcla todo.' }],
        image: null,
        owner: { username: 'lucia' },
        isOwner: false,
        isSaved: false,
        ...overrides,
      };
      foreign.set(recipe.uid, { recipe, visible: true });
      return foreignRecipe({ recipe, visible: true });
    },
    /** Its author changed it: new content and a new version. */
    updateForeign(uid: string, patch: Partial<Recipe>) {
      const entry = foreign.get(uid);
      if (!entry) return;
      entry.recipe = { ...entry.recipe, ...patch, uid, version: entry.recipe.version + 1 };
    },
    /**
     * Its author deleted it or made it private (decision Q-05). The tester's
     * link is not touched and nothing reaches the tester's feed.
     */
    hideForeign(uid: string) {
      const entry = foreign.get(uid);
      if (entry) entry.visible = false;
    },
    /** Its author made it public again: readable as before, two versions later. */
    showForeign(uid: string) {
      const entry = foreign.get(uid);
      if (!entry) return;
      entry.visible = true;
      entry.recipe = { ...entry.recipe, version: entry.recipe.version + 2 };
    },
    foreign,
    remoteDelete(uid: string) {
      const existing = records.get(uid);
      if (!existing) return;
      seq += 1;
      existing.version += 1;
      existing.changeSeq = seq;
      existing.deletedAt = '2026-12-07T18:00:00.000Z';
      if (existing.entity === 'pantry-plan') cascadePlanDeletion(uid);
    },
    /** A product marked "on another device". */
    remoteCheck(uid: string, checked: boolean, checkedAt: string) {
      const item = live(uid, 'shopping-list-item');
      if (!item) return;
      seq += 1;
      item.version += 1;
      item.changeSeq = seq;
      item.lastOpId = 'another-device';
      item.data = { ...item.data, checked, checkedAt };
    },
    /**
     * The list generated again "on another device": same products unless
     * `change` says otherwise, a new version of the list and of each product.
     */
    remoteRegenerate(
      listUid: string,
      change: (items: Array<Record<string, unknown>>) => Array<Record<string, unknown>> = (items) =>
        items,
    ) {
      const list = live(listUid, 'shopping-list');
      if (!list) return;
      const before = itemsOfList(listUid);
      const next = change(before.map((item) => ({ ...item.data, uid: item.uid })));
      const kept = new Set(next.map((item) => item.uid));
      seq += 1;
      list.version += 1;
      list.changeSeq = seq;
      list.lastOpId = 'another-device';
      for (const item of before) {
        if (kept.has(item.uid)) continue;
        seq += 1;
        item.version += 1;
        item.changeSeq = seq;
        item.deletedAt = '2026-12-07T18:00:00.000Z';
      }
      for (const { uid: itemUid, ...content } of next) {
        const uid = String(itemUid);
        seq += 1;
        records.set(uid, {
          entity: 'shopping-list-item',
          uid,
          version: (records.get(uid)?.version ?? 0) + 1,
          changeSeq: seq,
          lastOpId: 'another-device',
          deletedAt: null,
          data: { ...content, listUid },
        });
      }
    },
    /** Live products of a list as the server has them, in list order. */
    itemsOfList: (listUid: string) => itemsOfList(listUid).map(serialize),
  };
}

export type FakeServer = ReturnType<typeof createFakeServer>;
