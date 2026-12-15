import type { SharedListItem } from '@despensa/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestWorkspace, type TestWorkspace } from '@/test/harness';
import { MemoryLocalStore } from '@despensa/shared';
import { SharedListController, type SharedListState } from './shared-list-controller';

const item = (
  uid: string,
  name: string,
  overrides: Partial<SharedListItem> = {},
): SharedListItem => ({
  uid,
  ingredientName: name,
  quantity: { num: 1, den: 1 },
  unitUid: 'c0000000-0000-4000-8000-000000000001',
  unitName: 'pieza',
  storeName: null,
  origin: 'recipes',
  checked: false,
  checkedAt: null,
  checkedBy: null,
  sortOrder: 0,
  ...overrides,
});

const MILK = 'b0000000-0000-4000-8000-000000000001';
const BREAD = 'b0000000-0000-4000-8000-000000000002';

describe('SharedListController', () => {
  let ws: TestWorkspace;
  let token: string;
  let controller: SharedListController | null;

  const make = (options: Partial<ConstructorParameters<typeof SharedListController>[0]> = {}) => {
    controller = new SharedListController({ token, api: ws.sharedLists, ...options });
    return controller;
  };
  const settled = async (subject: SharedListController, status: SharedListState['status']) => {
    await vi.waitFor(() => expect(subject.getState().status).toBe(status));
    return subject.getState();
  };

  beforeEach(() => {
    ws = createTestWorkspace({ store: new MemoryLocalStore() });
    token = ws.server.shareForeignList({
      items: [item(MILK, 'Leche'), item(BREAD, 'Pan', { sortOrder: 1 })],
    });
    controller = null;
  });

  afterEach(async () => {
    controller?.stop();
    vi.useRealTimers();
    await ws.store.destroy();
  });

  it('reads the list with the session; the visit makes the user a member', async () => {
    const subject = make();
    subject.start();

    const state = await settled(subject, 'ready');

    expect(state.list).toMatchObject({ ownerName: 'ana', isOwner: false });
    expect(state.list?.items.map((entry) => entry.ingredientName)).toEqual(['Leche', 'Pan']);
    const [call] = ws.server.callsTo('GET', '/shared-lists/');
    expect(call?.headers.get('Authorization')).toBe(`Bearer ${ws.server.validToken}`);
    expect(ws.server.foreignShared.get(token)?.members.has('tester')).toBe(true);
  });

  it('a malformed token is unavailable without asking anybody', () => {
    token = 'not-a-token';
    const subject = make();
    subject.start();

    expect(subject.getState().status).toBe('unavailable');
    expect(ws.server.calls).toEqual([]);
  });

  it('a revoked link is unavailable, also when revoked while open', async () => {
    const subject = make();
    subject.start();
    await settled(subject, 'ready');

    ws.server.revokeForeignList(token);
    await subject.refresh();

    expect(subject.getState()).toEqual({ status: 'unavailable', list: null, stale: false });
  });

  it('offline before the first read: offline, and a retry reads it', async () => {
    ws.server.intercept(() => {
      throw new TypeError('offline');
    });
    const subject = make();
    subject.start();
    await settled(subject, 'offline');

    ws.server.intercept(null);
    await subject.refresh();
    expect(subject.getState().status).toBe('ready');
  });

  it('a mark shows at once, is sent with its time and says who made it', async () => {
    const subject = make({ now: () => new Date('2026-12-14T12:00:00.000Z') });
    subject.start();
    await settled(subject, 'ready');

    const pending = subject.toggle(MILK, true);
    expect(subject.getState().list?.items[0]).toMatchObject({ checked: true });

    expect(await pending).toEqual({ kind: 'saved' });
    expect(subject.getState().list?.items[0]).toMatchObject({
      checked: true,
      checkedBy: 'tester',
    });
    const [call] = ws.server.callsTo('PATCH', `/shared-lists/${token}/items/`);
    expect(call?.body).toEqual({
      data: { checked: true, checkedAt: '2026-12-14T12:00:00.000Z' },
    });
  });

  it('a mark that cannot be sent is undone and the list is flagged as stale', async () => {
    const subject = make();
    subject.start();
    await settled(subject, 'ready');
    ws.server.intercept(() => {
      throw new TypeError('offline');
    });

    expect(await subject.toggle(MILK, true)).toEqual({ kind: 'failed', reason: 'network' });
    expect(subject.getState().list?.items[0]?.checked).toBe(false);
    expect(subject.getState().stale).toBe(true);
  });

  it('a mark on a list revoked meanwhile reads it again: unavailable', async () => {
    const subject = make();
    subject.start();
    await settled(subject, 'ready');
    ws.server.revokeForeignList(token);

    expect(await subject.toggle(MILK, true)).toEqual({ kind: 'gone' });
    expect(subject.getState().status).toBe('unavailable');
  });

  it('reads again every interval while visible and when the page comes back', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const listeners = new Map<string, () => void>();
    const doc = {
      visibilityState: 'visible' as DocumentVisibilityState,
      addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    const subject = make({ refreshMs: 30_000, document: doc as never });
    subject.start();
    await settled(subject, 'ready');
    const reads = () => ws.server.callsTo('GET', '/shared-lists/').length;
    expect(reads()).toBe(1);

    ws.server.foreignCheck(token, BREAD, true, 'luis');
    vi.advanceTimersByTime(30_000);
    await vi.waitFor(() => expect(subject.getState().list?.items[1]?.checkedBy).toBe('luis'));
    expect(reads()).toBe(2);

    // Hidden: the timer does not read.
    doc.visibilityState = 'hidden';
    vi.advanceTimersByTime(30_000);
    expect(reads()).toBe(2);
    doc.visibilityState = 'visible';
    listeners.get('visibilitychange')?.();
    await vi.waitFor(() => expect(reads()).toBe(3));

    subject.stop();
    expect(listeners.size).toBe(0);
  });
});
