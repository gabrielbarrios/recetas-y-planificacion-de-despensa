/**
 * Returns ISO timestamps that never repeat or go backwards within this
 * runtime, so operations queued in the same millisecond keep their order.
 */
export function createMonotonicClock(now: () => number = Date.now): () => string {
  let last = 0;
  return () => {
    const current = now();
    last = current > last ? current : last + 1;
    return new Date(last).toISOString();
  };
}
