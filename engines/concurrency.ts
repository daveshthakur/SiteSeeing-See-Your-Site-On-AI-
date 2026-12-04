import { RUN_CONCURRENCY } from '../config/limits.ts';

/**
 * Executes async work items with a strict maximum concurrency cap while
 * preserving the original input order in the returned results array.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number = RUN_CONCURRENCY,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const cap = Math.max(1, Math.floor(limit));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  }

  const workerCount = Math.min(cap, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
