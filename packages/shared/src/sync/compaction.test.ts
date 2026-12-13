import { describe, expect, it } from 'vitest';
import { compactOperation, planEnqueue } from './compaction';
import type { OutboxOperation } from './protocol';

function op(overrides: Partial<OutboxOperation> = {}): OutboxOperation {
  return {
    opId: 'op-1',
    entity: 'store',
    uid: 'store-1',
    type: 'upsert',
    baseVersion: 0,
    payload: { name: 'Mercado' },
    createdAt: '2026-12-07T10:00:00.000Z',
    attempts: 0,
    status: 'pending',
    ...overrides,
  };
}

describe('compactOperation', () => {
  it('appends when nothing is queued for the record', () => {
    const incoming = op();
    expect(compactOperation(undefined, incoming)).toEqual({ action: 'append', op: incoming });
  });

  it('replaces a queued edit and keeps its baseVersion and position in the queue', () => {
    const queued = op({ opId: 'old', baseVersion: 3, createdAt: '2026-12-07T09:00:00.000Z' });
    const incoming = op({ opId: 'new', baseVersion: 3, payload: { name: 'Súper' } });
    expect(compactOperation(queued, incoming)).toEqual({
      action: 'replace',
      replacedOpId: 'old',
      op: { ...incoming, baseVersion: 3, createdAt: '2026-12-07T09:00:00.000Z' },
    });
  });

  it('turns ten offline edits of one record into a single operation', () => {
    let queue: OutboxOperation[] = [];
    for (let index = 1; index <= 10; index += 1) {
      const incoming = op({
        opId: `op-${index}`,
        payload: { name: `Edit ${index}` },
        createdAt: `2026-12-07T10:00:${String(index).padStart(2, '0')}.000Z`,
      });
      const plan = planEnqueue(queue, incoming);
      queue = queue.filter((item) => !plan.remove.includes(item.opId));
      if (plan.put) queue.push(plan.put);
    }
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      opId: 'op-10',
      payload: { name: 'Edit 10' },
      baseVersion: 0,
      createdAt: '2026-12-07T10:00:01.000Z',
    });
  });

  it('cancels a create followed by a delete before syncing', () => {
    const queued = op({ opId: 'create', baseVersion: 0 });
    const incoming = op({ opId: 'delete', type: 'delete', payload: null });
    expect(compactOperation(queued, incoming)).toEqual({
      action: 'cancel',
      replacedOpId: 'create',
    });
  });

  it('keeps the delete when the record already exists on the server', () => {
    const queued = op({ opId: 'edit', baseVersion: 4 });
    const incoming = op({ opId: 'delete', type: 'delete', payload: null, baseVersion: 4 });
    expect(compactOperation(queued, incoming)).toMatchObject({
      action: 'replace',
      replacedOpId: 'edit',
      op: { opId: 'delete', type: 'delete', baseVersion: 4 },
    });
  });

  it('appends behind an operation that is being sent', () => {
    const queued = op({ opId: 'sending', status: 'sending', attempts: 1 });
    const incoming = op({ opId: 'new' });
    expect(compactOperation(queued, incoming)).toEqual({ action: 'append', op: incoming });
  });

  it('appends behind an operation whose outcome is unknown (sent before, still pending)', () => {
    const queued = op({ opId: 'maybe-applied', status: 'pending', attempts: 2 });
    const incoming = op({ opId: 'new' });
    expect(compactOperation(queued, incoming)).toEqual({ action: 'append', op: incoming });
  });

  it('replaces an operation the server rejected, so a corrected edit is sent in its place', () => {
    const failed = op({
      opId: 'failed',
      status: 'failed',
      attempts: 1,
      lastError: 'Nombre duplicado',
    });
    const incoming = op({ opId: 'fixed', payload: { name: 'Otro nombre' } });
    const result = compactOperation(failed, incoming);
    expect(result).toMatchObject({ action: 'replace', replacedOpId: 'failed' });
    expect(result.action === 'replace' && result.op.status).toBe('pending');
    expect(result.action === 'replace' && result.op.lastError).toBeUndefined();
  });

  it('never compacts image operations', () => {
    const queued = op({ opId: 'image', type: 'image' });
    const incoming = op({ opId: 'edit' });
    expect(compactOperation(queued, incoming)).toEqual({ action: 'append', op: incoming });
    expect(compactOperation(incoming, queued)).toEqual({ action: 'append', op: queued });
  });
});

describe('planEnqueue', () => {
  it('compacts against the newest queued operation of the record', () => {
    const inFlight = op({
      opId: 'a',
      status: 'sending',
      attempts: 1,
      createdAt: '2026-12-07T10:00:00.000Z',
    });
    const waiting = op({ opId: 'b', baseVersion: 0, createdAt: '2026-12-07T10:00:05.000Z' });
    const incoming = op({ opId: 'c', createdAt: '2026-12-07T10:00:09.000Z' });
    expect(planEnqueue([waiting, inFlight], incoming)).toEqual({
      remove: ['b'],
      put: { ...incoming, baseVersion: 0, createdAt: '2026-12-07T10:00:05.000Z' },
    });
  });

  it('removes both operations when a never-sent create is deleted', () => {
    const create = op({ opId: 'create' });
    const incoming = op({ opId: 'delete', type: 'delete', payload: null });
    expect(planEnqueue([create], incoming)).toEqual({ remove: ['create'] });
  });

  it('keeps the delete when an earlier operation may have created the record on the server', () => {
    const maybeApplied = op({
      opId: 'a',
      status: 'pending',
      attempts: 1,
      createdAt: '2026-12-07T10:00:00.000Z',
    });
    const edit = op({ opId: 'b', createdAt: '2026-12-07T10:00:05.000Z' });
    const incoming = op({
      opId: 'delete',
      type: 'delete',
      payload: null,
      createdAt: '2026-12-07T10:00:09.000Z',
    });
    const plan = planEnqueue([maybeApplied, edit], incoming);
    expect(plan.remove).toEqual(['b']);
    expect(plan.put).toMatchObject({
      opId: 'delete',
      type: 'delete',
      createdAt: '2026-12-07T10:00:05.000Z',
    });
  });
});
