import { isShareToken } from '@despensa/shared';
import type { SharedList, SharedListItem } from '@despensa/types';
import type { SharedListsApi } from '../api/shared-lists-api';
import { isApiError, isNetworkError } from '../api/errors';

export type SharedListStatus =
  /** First read in progress. */
  | 'loading'
  | 'ready'
  /** The link is malformed, was revoked, or its plan was deleted (the server answers the same 404). */
  | 'unavailable'
  /** No connection and nothing read yet. */
  | 'offline'
  /** The server failed and nothing was read yet. */
  | 'error';

export interface SharedListState {
  status: SharedListStatus;
  /** The list as last read, with the marks being sent already applied. */
  list: SharedList | null;
  /** The last read or mark could not reach the server: the list may be out of date. */
  stale: boolean;
}

export type ToggleOutcome =
  | { kind: 'saved' }
  /** Could not be sent: the mark was undone. */
  | { kind: 'failed'; reason: 'network' | 'server' }
  /** The product or the whole list is no longer there; the list was read again. */
  | { kind: 'gone' };

export interface SharedListControllerOptions {
  token: string;
  api: Pick<SharedListsApi, 'get' | 'check'>;
  /** How often the list is read again while the page is visible. */
  refreshMs?: number;
  now?: () => Date;
  /** The page's document and window; absent under tests that do not need them. */
  document?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

/** 30 s: often enough to see what others check while shopping together. */
export const SHARED_LIST_REFRESH_MS = 30_000;

type Mark = { checked: boolean; checkedAt: string };

const markTime = (value: string | null): number =>
  value === null ? Number.NEGATIVE_INFINITY : Date.parse(value);

/**
 * The public page of a shared shopping list (`/compartida/?t=`), without a
 * session and without a local database: the list is read from the server,
 * read again when the page comes back to the foreground and every
 * `refreshMs`, and each mark is sent at once. A mark shows immediately and is
 * undone if it cannot be sent.
 *
 * Framework-free; React reads it through `subscribe` / `getState`.
 */
export class SharedListController {
  private state: SharedListState = { status: 'loading', list: null, stale: false };
  private readonly listeners = new Set<() => void>();
  /** The list as the server last answered, without local marks. */
  private remote: SharedList | null = null;
  /** Marks being sent, by product uid: they win over any read until answered. */
  private readonly pending = new Map<string, Mark>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private reading: Promise<void> | null = null;
  private abort: AbortController | null = null;
  private stopped = true;
  private readonly now: () => Date;

  constructor(private readonly options: SharedListControllerOptions) {
    this.now = options.now ?? (() => new Date());
    if (!isShareToken(options.token)) {
      this.state = { status: 'unavailable', list: null, stale: false };
    }
  }

  getState = (): SharedListState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Reads the list and keeps it fresh until `stop`. */
  start(): void {
    if (!this.stopped || this.state.status === 'unavailable') return;
    this.stopped = false;
    void this.refresh();
    this.timer = setInterval(() => {
      if (this.options.document?.visibilityState !== 'hidden') void this.refresh();
    }, this.options.refreshMs ?? SHARED_LIST_REFRESH_MS);
    this.options.document?.addEventListener('visibilitychange', this.onVisibility);
    this.options.window?.addEventListener('online', this.onOnline);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.abort?.abort();
    this.abort = null;
    this.reading = null;
    this.options.document?.removeEventListener('visibilitychange', this.onVisibility);
    this.options.window?.removeEventListener('online', this.onOnline);
  }

  /** Reads the list again. Concurrent calls share one request. */
  refresh(): Promise<void> {
    if (this.state.status === 'unavailable') return Promise.resolve();
    if (!this.reading) {
      const reading = this.read().finally(() => {
        if (this.reading === reading) this.reading = null;
      });
      this.reading = reading;
    }
    return this.reading;
  }

  /** Marks or unmarks a product: shown at once, sent now, undone if it fails. */
  async toggle(itemUid: string, checked: boolean): Promise<ToggleOutcome> {
    const mark: Mark = { checked, checkedAt: this.now().toISOString() };
    this.pending.set(itemUid, mark);
    this.publish();
    try {
      const answer = await this.options.api.check(this.options.token, itemUid, mark);
      if (this.pending.get(itemUid) === mark) this.pending.delete(itemUid);
      this.applyItem(answer);
      this.set({ stale: false });
      return { kind: 'saved' };
    } catch (error) {
      if (this.pending.get(itemUid) === mark) this.pending.delete(itemUid);
      if (isApiError(error) && error.status === 404) {
        await this.refresh();
        return { kind: 'gone' };
      }
      this.publish();
      if (isNetworkError(error)) {
        this.set({ stale: true });
        return { kind: 'failed', reason: 'network' };
      }
      return { kind: 'failed', reason: 'server' };
    }
  }

  // ---------------------------------------------------------------------------

  private onVisibility = () => {
    if (this.options.document?.visibilityState === 'visible') void this.refresh();
  };

  private onOnline = () => {
    void this.refresh();
  };

  private async read(): Promise<void> {
    const abort = new AbortController();
    this.abort = abort;
    if (this.remote === null && this.state.status !== 'loading') {
      this.state = { status: 'loading', list: null, stale: false };
      this.emit();
    }
    try {
      const list = await this.options.api.get(this.options.token, abort.signal);
      if (abort.signal.aborted) return;
      this.remote = list;
      this.state = { ...this.state, status: 'ready', stale: false };
      this.publish();
    } catch (error) {
      if (abort.signal.aborted) return;
      if (isApiError(error) && error.status === 404) {
        // Revoked while open: nothing of it stays on screen.
        this.remote = null;
        this.pending.clear();
        this.state = { status: 'unavailable', list: null, stale: false };
        this.emit();
        return;
      }
      const network = isNetworkError(error);
      if (this.remote === null) {
        this.state = { status: network ? 'offline' : 'error', list: null, stale: false };
        this.emit();
      } else {
        this.set({ stale: true });
      }
    }
  }

  /** A product as the server answered a mark: its newest mark wins. */
  private applyItem(answer: SharedListItem): void {
    if (!this.remote) return;
    this.remote = {
      ...this.remote,
      items: this.remote.items.map((item) =>
        item.uid === answer.uid && markTime(answer.checkedAt) >= markTime(item.checkedAt)
          ? answer
          : item,
      ),
    };
    this.publish();
  }

  /** Recomputes the visible list: the server's, with the marks being sent on top. */
  private publish(): void {
    const remote = this.remote;
    const list = remote && {
      ...remote,
      items: remote.items.map((item) => {
        const mark = this.pending.get(item.uid);
        return mark ? { ...item, ...mark } : item;
      }),
    };
    this.state = { ...this.state, list };
    this.emit();
  }

  private set(patch: Partial<SharedListState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
