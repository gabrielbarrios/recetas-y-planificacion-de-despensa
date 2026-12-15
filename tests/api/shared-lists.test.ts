/**
 * Shopping lists shared by link (API_SPECIFICATION §7, "Lista compartida").
 * The owner shares and revokes; whoever opens the link signed in becomes a
 * member who can read the list and check its products, nothing else. The
 * permission and privacy cases are the point of this file and are not trimmed.
 */
import type {
  SharedList,
  SharedListItem,
  SharedListSummary,
  ShoppingList,
  ShoppingListItem,
  ShoppingListShare,
} from '@despensa/types';
import {
  sharedListItemSchema,
  sharedListSchema,
  sharedListsIndexSchema,
  shoppingListShareResponseSchema,
} from '@despensa/validation';
import { beforeAll, describe, expect, it } from 'vitest';
import { allChanges, call, createUser, expectError, lastSeq, type TestUser } from '../support/api';
import { sql } from '../support/db';
import { LIMITED_API_URL } from '../support/env';
import { uuid } from '../support/ids';
import { deletePlan } from '../support/plans';
import {
  at,
  createKitchen,
  createList,
  feedByUid,
  itemData,
  listData,
  manualItemData,
  patchItem,
  putList,
} from '../support/shopping';

const share = (token: string | null, listUid: string, baseUrl?: string) =>
  call<{ data: ShoppingListShare }>('PUT', `/shopping-lists/${listUid}/share`, {
    token,
    baseUrl,
  });

const unshare = (token: string | null, listUid: string) =>
  call('DELETE', `/shopping-lists/${listUid}/share`, { token });

const openList = (token: string | null, shareToken: string, baseUrl?: string) =>
  call<{ data: SharedList }>('GET', `/shared-lists/${shareToken}`, { token, baseUrl });

const sharedWithMe = (token: string | null, baseUrl?: string) =>
  call<{ data: SharedListSummary[] }>('GET', '/shared-lists', { token, baseUrl });

const mark = (
  token: string | null,
  shareToken: string,
  itemUid: string,
  checked: boolean,
  checkedAt: string,
  opId?: string,
) =>
  call<{ data: SharedListItem }>('PATCH', `/shared-lists/${shareToken}/items/${itemUid}`, {
    token,
    body: { data: { checked, checkedAt } },
    ...(opId ? { opId } : {}),
  });

const SHARED_KEYS = [
  'endDate',
  'generatedAt',
  'isOwner',
  'items',
  'ownerName',
  'planName',
  'startDate',
];
const SHARED_ITEM_KEYS = [
  'checked',
  'checkedAt',
  'checkedBy',
  'ingredientName',
  'origin',
  'quantity',
  'sortOrder',
  'storeName',
  'uid',
  'unitName',
  'unitUid',
];

const memberships = (shareToken: string): number =>
  Number(
    sql(
      `SELECT count(*) FROM shopping_list_members m JOIN shopping_lists l ON l.id = m.list_id
        WHERE l.share_token = '${shareToken.replace(/[^A-Za-z0-9_-]/g, '')}'`,
    )[0]?.[0],
  );

interface SharedKitchen {
  owner: TestUser;
  planUid: string;
  planVersion: number;
  listUid: string;
  items: ShoppingListItem[];
  token: string;
}

/** An owner with a plan, a list of three products (one excluded) and its link. */
async function sharedKitchen(prefix: string): Promise<SharedKitchen> {
  const owner = await createUser(`${prefix}Own`);
  const { recipe, plan } = await createKitchen(owner.jwt, 'Arroz compartido');
  const list = await createList(owner.jwt, plan.uid, [
    itemData(recipe, { ingredientName: 'Arroz', sortOrder: 0 }),
    itemData(recipe, { ingredientName: 'Jitomate', sortOrder: 1, excluded: true }),
    manualItemData({ ingredientName: 'Pimienta', sortOrder: 2 }),
  ]);
  const shared = await share(owner.jwt, list.uid);
  expect(shared.status).toBe(201);
  return {
    owner,
    planUid: plan.uid,
    planVersion: plan.version,
    listUid: list.uid,
    items: list.items,
    token: shared.body.data.token,
  };
}

async function listHeader(user: TestUser, listUid: string): Promise<ShoppingList> {
  const change = (await feedByUid(user.jwt)).get(listUid);
  return change?.record as unknown as ShoppingList;
}

describe('PUT /shopping-lists/:uid/share', () => {
  it('creates the link once: a 43-character token, no members, in the owner’s feed', async () => {
    const owner = await createUser('ShrCreate');
    const { recipe, plan } = await createKitchen(owner.jwt);
    const list = await createList(owner.jwt, plan.uid, [itemData(recipe)]);

    const first = await share(owner.jwt, list.uid);
    expect(first.status).toBe(201);
    expect(shoppingListShareResponseSchema.safeParse(first.body).success).toBe(true);
    expect(first.body.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.body.data.members).toEqual([]);
    expect(first.headers.get('cache-control')).not.toBe('public');

    const header = await listHeader(owner, list.uid);
    expect(header.version).toBe(list.version + 1);
    expect(header.share).toEqual(first.body.data);

    const seq = await lastSeq(owner.jwt);
    const again = await share(owner.jwt, list.uid);
    expect(again.status).toBe(200);
    expect(again.body.data).toEqual(first.body.data);
    expect(await lastSeq(owner.jwt)).toBe(seq);
  });

  it('regenerating the list keeps the link', async () => {
    const kitchen = await sharedKitchen('ShrRegen');
    const header = await listHeader(kitchen.owner, kitchen.listUid);
    const regenerated = await putList(
      kitchen.owner.jwt,
      listData(kitchen.planUid, [manualItemData({ ingredientName: 'Sal' })], {
        generatedAt: at(5),
      }),
      { uid: kitchen.listUid, baseVersion: header.version },
    );
    expect(regenerated.status).toBe(200);
    expect(regenerated.body.data.share?.token).toBe(kitchen.token);
    const opened = await openList(kitchen.owner.jwt, kitchen.token);
    expect(opened.body.data.items.map((item) => item.ingredientName)).toEqual(['Sal']);
  });

  it('a list of somebody else, a missing one and a deleted one answer the same 404', async () => {
    const kitchen = await sharedKitchen('ShrForeign');
    const stranger = await createUser('ShrStranger');
    const seq = await lastSeq(kitchen.owner.jwt);

    const foreign = await share(stranger.jwt, kitchen.listUid);
    expectError(foreign, 404, 'NOT_FOUND');
    expect(foreign.text).not.toContain(kitchen.token);
    expectError(await unshare(stranger.jwt, kitchen.listUid), 404, 'NOT_FOUND');
    expectError(await share(stranger.jwt, uuid()), 404, 'NOT_FOUND');
    expect(await lastSeq(kitchen.owner.jwt)).toBe(seq);

    const plan = (await feedByUid(kitchen.owner.jwt)).get(kitchen.planUid)!;
    expect((await deletePlan(kitchen.owner.jwt, kitchen.planUid, plan.version)).status).toBe(204);
    expectError(await share(kitchen.owner.jwt, kitchen.listUid), 404, 'NOT_FOUND');
  });

  it('needs a session', async () => {
    expectError(await share(null, uuid()), 401, 'UNAUTHENTICATED');
    expectError(await unshare(null, uuid()), 401, 'UNAUTHENTICATED');
  });
});

describe('GET /shared-lists/:token', () => {
  let kitchen: SharedKitchen;
  let member: TestUser;
  let opened: Awaited<ReturnType<typeof openList>>;

  beforeAll(async () => {
    kitchen = await sharedKitchen('ShrRead');
    member = await createUser('ShrMember');
    opened = await openList(member.jwt, kitchen.token);
  });

  it('shows the plan, its dates, who made the list and only the products to buy', () => {
    expect(opened.status).toBe(200);
    expect(sharedListSchema.safeParse(opened.body).success).toBe(true);
    const data = opened.body.data;
    expect(Object.keys(data).sort()).toEqual(SHARED_KEYS);
    expect(data).toMatchObject({
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      ownerName: kitchen.owner.username,
      isOwner: false,
    });
    expect(data.items.map((item) => item.ingredientName)).toEqual(['Arroz', 'Pimienta']);
    for (const item of data.items) expect(Object.keys(item).sort()).toEqual(SHARED_ITEM_KEYS);
    // The unit uid (catalog or custom) is the owner's item unit, so a member can group by it.
    for (const item of data.items) {
      const own = kitchen.items.find((candidate) => candidate.uid === item.uid);
      expect(item.unitUid).toBe(own?.unitUid);
    }
  });

  it('carries nothing internal: no recipe origins, plan or owner ids, nor the excluded product', () => {
    expect(opened.text).not.toContain(kitchen.planUid);
    expect(opened.text).not.toContain('Arroz compartido');
    expect(opened.text).not.toContain('Jitomate');
    expect(opened.text).not.toContain(kitchen.listUid);
    expect(opened.text).not.toContain(kitchen.token);
    expect(opened.text).not.toMatch(/"(sources|recipeUid|ingredientUid|planUid|storeUid)"/);
  });

  it('is never cached nor indexed', () => {
    expect(opened.headers.get('cache-control')).toBe('no-store');
    expect(opened.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('the first visit joins the list once; the owner sees the member in the feed', async () => {
    expect(memberships(kitchen.token)).toBe(1);
    const header = await listHeader(kitchen.owner, kitchen.listUid);
    expect(header.share?.members).toEqual([{ username: member.username }]);

    const seq = await lastSeq(kitchen.owner.jwt);
    const twice = await Promise.all([
      openList(member.jwt, kitchen.token),
      openList(member.jwt, kitchen.token),
    ]);
    expect(twice.map((response) => response.status)).toEqual([200, 200]);
    expect(memberships(kitchen.token)).toBe(1);
    expect(await lastSeq(kitchen.owner.jwt)).toBe(seq);
  });

  it('the owner opening the link reads it as owner and does not become a member', async () => {
    const own = await openList(kitchen.owner.jwt, kitchen.token);
    expect(own.status).toBe(200);
    expect(own.body.data.isOwner).toBe(true);
    expect(memberships(kitchen.token)).toBe(1);
  });

  it('a malformed or unknown token answers the same 404, and no session 401', async () => {
    const malformed = await openList(member.jwt, 'no-es-un-token');
    expectError(malformed, 404, 'NOT_FOUND');
    const unknown = await openList(member.jwt, 'A'.repeat(43));
    expectError(unknown, 404, 'NOT_FOUND');
    expect(unknown.body).toEqual(malformed.body);
    expectError(await openList(null, kitchen.token), 401, 'UNAUTHENTICATED');
    expectError(await openList('token-falso', kitchen.token), 401, 'UNAUTHENTICATED');
  });
});

describe('GET /shared-lists', () => {
  it('lists only the lists the caller joined, with what is left to buy', async () => {
    const kitchen = await sharedKitchen('ShrIndex');
    const member = await createUser('ShrIdxMember');
    const outsider = await createUser('ShrIdxOut');
    await openList(member.jwt, kitchen.token);
    const arroz = kitchen.items.find((item) => item.ingredientName === 'Arroz')!;
    expect((await mark(member.jwt, kitchen.token, arroz.uid, true, at(10))).status).toBe(200);

    const mine = await sharedWithMe(member.jwt);
    expect(mine.status).toBe(200);
    expect(sharedListsIndexSchema.safeParse(mine.body).success).toBe(true);
    expect(mine.body.data).toEqual([
      {
        token: kitchen.token,
        planName: expect.any(String) as string,
        startDate: '2026-12-07',
        endDate: '2026-12-07',
        ownerName: kitchen.owner.username,
        total: 2,
        checked: 1,
      },
    ]);
    expect(mine.headers.get('cache-control')).toBe('no-store');
    expect((await sharedWithMe(outsider.jwt)).body.data).toEqual([]);
    // The owner's own list is not "shared with" them.
    expect((await sharedWithMe(kitchen.owner.jwt)).body.data).toEqual([]);
    expectError(await sharedWithMe(null), 401, 'UNAUTHENTICATED');
  });
});

describe('PATCH /shared-lists/:token/items/:itemUid', () => {
  let kitchen: SharedKitchen;
  let member: TestUser;
  let arroz: ShoppingListItem;

  beforeAll(async () => {
    kitchen = await sharedKitchen('ShrMark');
    member = await createUser('ShrMarker');
    expect((await openList(member.jwt, kitchen.token)).status).toBe(200);
    arroz = kitchen.items.find((item) => item.ingredientName === 'Arroz')!;
  });

  it('a member marks a product: it records who, and reaches the owner’s feed', async () => {
    const cursor = (await allChanges(kitchen.owner.jwt)).cursor;
    const response = await mark(member.jwt, kitchen.token, arroz.uid, true, at(20));
    expect(response.status).toBe(200);
    expect(sharedListItemSchema.safeParse(response.body.data).success).toBe(true);
    expect(response.body.data).toMatchObject({
      uid: arroz.uid,
      checked: true,
      checkedAt: at(20),
      checkedBy: member.username,
    });

    const changes = (await allChanges(kitchen.owner.jwt, 200, cursor)).changes;
    expect(changes.map((change) => change.uid)).toEqual([arroz.uid]);
    expect(changes[0]?.record).toMatchObject({
      checked: true,
      checkedBy: member.username,
      version: arroz.version + 1,
    });
  });

  it('the latest checkedAt wins and a repeat changes nothing', async () => {
    const seq = await lastSeq(kitchen.owner.jwt);
    const older = await mark(member.jwt, kitchen.token, arroz.uid, false, at(15));
    expect(older.body.data).toMatchObject({ checked: true, checkedAt: at(20) });
    const same = await mark(member.jwt, kitchen.token, arroz.uid, true, at(20));
    expect(same.body.data.checkedBy).toBe(member.username);
    expect(await lastSeq(kitchen.owner.jwt)).toBe(seq);

    const unchecked = await mark(member.jwt, kitchen.token, arroz.uid, false, at(25));
    expect(unchecked.body.data).toMatchObject({ checked: false, checkedBy: member.username });
  });

  it('the owner’s marks record the owner, through either route, and a regeneration keeps who', async () => {
    const own = await patchItem(kitchen.owner.jwt, arroz.uid, { checked: true, checkedAt: at(30) });
    expect(own.status).toBe(200);
    expect(own.body.data.checkedBy).toBe(kitchen.owner.username);

    const viaLink = await mark(kitchen.owner.jwt, kitchen.token, arroz.uid, false, at(31));
    expect(viaLink.body.data).toMatchObject({ checked: false, checkedBy: kitchen.owner.username });

    expect((await mark(member.jwt, kitchen.token, arroz.uid, true, at(32))).status).toBe(200);
    const header = await listHeader(kitchen.owner, kitchen.listUid);
    // The owner regenerates with the mark they knew (older): the member's stays, with its author.
    const stale = kitchen.items.map((item) =>
      item.uid === arroz.uid
        ? { ...item, checked: false, checkedAt: at(31) }
        : { ...item, checked: item.checked, checkedAt: item.checkedAt },
    );
    const regenerated = await putList(
      kitchen.owner.jwt,
      listData(
        kitchen.planUid,
        stale.map((item) => ({
          uid: item.uid,
          ingredientUid: item.ingredientUid,
          ingredientName: item.ingredientName,
          quantity: item.quantity,
          unitUid: item.unitUid,
          unitName: item.unitName,
          storeUid: item.storeUid,
          storeName: item.storeName,
          origin: item.origin,
          excluded: item.excluded,
          sources: item.sources,
          checked: item.checked,
          checkedAt: item.checkedAt,
          sortOrder: item.sortOrder,
        })),
      ),
      { uid: kitchen.listUid, baseVersion: header.version },
    );
    expect(regenerated.status).toBe(200);
    const kept = regenerated.body.data.items.find((item) => item.uid === arroz.uid);
    expect(kept).toMatchObject({ checked: true, checkedAt: at(32), checkedBy: member.username });
  });

  it('an excluded product, a product of another list and a bad token answer the same 404', async () => {
    const jitomate = kitchen.items.find((item) => item.excluded)!;
    const elsewhere = await sharedKitchen('ShrMarkB');
    const seqA = await lastSeq(kitchen.owner.jwt);
    const seqB = await lastSeq(elsewhere.owner.jwt);

    const responses = [
      await mark(member.jwt, kitchen.token, jitomate.uid, true, at(40)),
      // A token of one list never reaches the products of another.
      await mark(member.jwt, kitchen.token, elsewhere.items[0]!.uid, true, at(40)),
      await mark(member.jwt, 'A'.repeat(43), arroz.uid, true, at(40)),
      await mark(member.jwt, kitchen.token, uuid(), true, at(40)),
      await mark(member.jwt, kitchen.token, 'no-es-uid', true, at(40)),
    ];
    for (const response of responses) expectError(response, 404, 'NOT_FOUND');
    expect(await lastSeq(kitchen.owner.jwt)).toBe(seqA);
    expect(await lastSeq(elsewhere.owner.jwt)).toBe(seqB);
  });

  it('a signed-in user who never opened the link cannot mark; nobody can without a session', async () => {
    const stranger = await createUser('ShrNoJoin');
    expectError(await mark(stranger.jwt, kitchen.token, arroz.uid, true, at(50)), 404, 'NOT_FOUND');
    expectError(await mark(null, kitchen.token, arroz.uid, true, at(50)), 401, 'UNAUTHENTICATED');
  });

  it('validates the body', async () => {
    const response = await call('PATCH', `/shared-lists/${kitchen.token}/items/${arroz.uid}`, {
      token: member.jwt,
      body: { data: { checked: 'sí' } },
    });
    expectError(response, 422, 'VALIDATION_ERROR');
  });
});

describe('what a member cannot do', () => {
  let kitchen: SharedKitchen;
  let member: TestUser;

  beforeAll(async () => {
    kitchen = await sharedKitchen('ShrLimit');
    member = await createUser('ShrLimited');
    expect((await openList(member.jwt, kitchen.token)).status).toBe(200);
  });

  it('cannot share, revoke, regenerate, or mark through the owner’s routes', async () => {
    const seq = await lastSeq(kitchen.owner.jwt);
    expectError(await share(member.jwt, kitchen.listUid), 404, 'NOT_FOUND');
    expectError(await unshare(member.jwt, kitchen.listUid), 404, 'NOT_FOUND');
    expectError(
      await putList(member.jwt, listData(kitchen.planUid, []), {
        uid: kitchen.listUid,
        baseVersion: 3,
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await patchItem(member.jwt, kitchen.items[0]!.uid, { checked: true, checkedAt: at(60) }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await deletePlan(member.jwt, kitchen.planUid, kitchen.planVersion),
      404,
      'NOT_FOUND',
    );
    expect(await lastSeq(kitchen.owner.jwt)).toBe(seq);
    expect((await openList(member.jwt, kitchen.token)).status).toBe(200);
  });

  it('their feed carries none of the owner’s records, nor the token', async () => {
    const feed = await allChanges(member.jwt);
    const uids = feed.changes.map((change) => change.uid);
    expect(uids).not.toContain(kitchen.listUid);
    expect(uids).not.toContain(kitchen.planUid);
    for (const item of kitchen.items) expect(uids).not.toContain(item.uid);
    expect(JSON.stringify(feed.changes)).not.toContain(kitchen.token);
  });
});

describe('revoking the link and deleting the plan', () => {
  it('revoking removes every member at once; sharing again makes a new link without members', async () => {
    const kitchen = await sharedKitchen('ShrRevoke');
    const member = await createUser('ShrRevoked');
    await openList(member.jwt, kitchen.token);
    const before = await listHeader(kitchen.owner, kitchen.listUid);

    const revoked = await unshare(kitchen.owner.jwt, kitchen.listUid);
    expect(revoked.status).toBe(204);
    expect(memberships(kitchen.token)).toBe(0);
    const after = await listHeader(kitchen.owner, kitchen.listUid);
    expect(after.share).toBeNull();
    expect(after.version).toBe(before.version + 1);

    expectError(await openList(member.jwt, kitchen.token), 404, 'NOT_FOUND');
    expectError(
      await mark(member.jwt, kitchen.token, kitchen.items[0]!.uid, true, at(70)),
      404,
      'NOT_FOUND',
    );
    expect((await sharedWithMe(member.jwt)).body.data).toEqual([]);
    // Revoking what is not shared changes nothing.
    const seq = await lastSeq(kitchen.owner.jwt);
    expect((await unshare(kitchen.owner.jwt, kitchen.listUid)).status).toBe(204);
    expect(await lastSeq(kitchen.owner.jwt)).toBe(seq);

    const again = await share(kitchen.owner.jwt, kitchen.listUid);
    expect(again.status).toBe(201);
    expect(again.body.data.token).not.toBe(kitchen.token);
    expect(again.body.data.members).toEqual([]);
    expect((await openList(member.jwt, again.body.data.token)).status).toBe(200);
  });

  it('deleting the plan kills the link and its members', async () => {
    const kitchen = await sharedKitchen('ShrPlanGone');
    const member = await createUser('ShrPlanMember');
    await openList(member.jwt, kitchen.token);
    const plan = (await feedByUid(kitchen.owner.jwt)).get(kitchen.planUid)!;

    expect((await deletePlan(kitchen.owner.jwt, kitchen.planUid, plan.version)).status).toBe(204);

    expectError(await openList(member.jwt, kitchen.token), 404, 'NOT_FOUND');
    expectError(await openList(kitchen.owner.jwt, kitchen.token), 404, 'NOT_FOUND');
    expect(memberships(kitchen.token)).toBe(0);
    expect((await sharedWithMe(member.jwt)).body.data).toEqual([]);
  });
});

describe.skipIf(LIMITED_API_URL === null)('rate limit of the shared lists', () => {
  it('reading is limited per user, with its own counter', async () => {
    const baseUrl = LIMITED_API_URL ?? '';
    // Created on the main instance: the limited one has a register limit of 3 per IP.
    const user = await createUser('ShrRate');
    const statuses: number[] = [];
    // SEARCH_RATE_LIMIT_MAX=5 per minute on this instance (scripts/run.mjs).
    for (let index = 0; index < 5; index += 1) {
      statuses.push((await sharedWithMe(user.jwt, baseUrl)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200]);
    const limited = await sharedWithMe(user.jwt, baseUrl);
    expectError(limited, 429, 'RATE_LIMITED');
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    // The public search keeps its own count.
    const search = await call('GET', '/recipes/public', { token: user.jwt, baseUrl });
    expect(search.status).toBe(200);
  });
});
