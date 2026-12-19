export const DEFAULT_UPLOAD_CONCURRENCY = 2;

export type UploadQueueItemStatus = 'queued' | 'uploading' | 'done' | 'error';

export interface UploadQueueItem {
  id: string;
  file: File;
  key: string;
  status: UploadQueueItemStatus;
  error?: string;
}

export interface UploadBatchSummary<T> {
  succeeded: Array<{ item: UploadQueueItem; result: T }>;
  failed: Array<{ item: UploadQueueItem; error: unknown }>;
}

/**
 * Runs uploads with a strict concurrency cap so dropping many large photos
 * never floods the API server's RAM with simultaneous multipart bodies.
 */
export async function runWithConcurrencyLimit<TItem, TResult>(
  items: TItem[],
  concurrency: number,
  worker: (item: TItem, index: number) => Promise<TResult>,
): Promise<Array<{ status: 'fulfilled'; item: TItem; value: TResult } | { status: 'rejected'; item: TItem; reason: unknown }>> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results: Array<
    | { status: 'fulfilled'; item: TItem; value: TResult }
    | { status: 'rejected'; item: TItem; reason: unknown }
  > = new Array(items.length);

  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      const item = items[currentIndex];
      try {
        const value = await worker(item, currentIndex);
        results[currentIndex] = { status: 'fulfilled', item, value };
      } catch (reason) {
        results[currentIndex] = { status: 'rejected', item, reason };
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}
