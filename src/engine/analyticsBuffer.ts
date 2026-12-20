import { sendRequest } from '../messaging/bus.ts';
import type {
  AnalyticsBatchEvent,
  ContentType,
  PlatformId,
} from '../types/index.ts';

export interface ItemsHiddenEvent {
  type: 'ITEMS_HIDDEN';
  platform: PlatformId;
  contentType: ContentType;
  count: number;
}

export interface AnalyticsBufferOptions {
  flushIntervalMs?: number;
  sendBatch?: (events: AnalyticsBatchEvent[]) => Promise<unknown>;
  onItemsHidden?: (event: ItemsHiddenEvent) => void;
  doc?: Document;
  win?: Window;
}

/**
 * Aggregates hidden-item and blocked-redirect analytics events in memory and
 * flushes them in batches every 5 seconds (or immediately on page hide /
 * redirect) to minimize `browser.storage.local` writes.
 */
export function createAnalyticsBuffer(options: AnalyticsBufferOptions = {}) {
  const flushIntervalMs = options.flushIntervalMs ?? 5000;
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const sendBatch =
    options.sendBatch ??
    ((events: AnalyticsBatchEvent[]) =>
      sendRequest('RECORD_ANALYTICS_BATCH', { events }));

  const buckets = new Map<string, AnalyticsBatchEvent>();
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let started = false;

  function clearScheduledFlush(): void {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  function scheduleFlush(): void {
    if (!started || buckets.size === 0 || timerId !== null) return;
    timerId = setTimeout(() => {
      timerId = null;
      void flush();
    }, flushIntervalMs);
  }

  function addToBucket(event: AnalyticsBatchEvent): void {
    if (!Number.isFinite(event.count)) return;
    const count = Math.floor(event.count);
    if (count <= 0) return;
    const isRedirect = event.isRedirect === true || event.contentType === 'redirect';
    const key = `${event.platform}:${event.contentType}:${isRedirect ? '1' : '0'}`;
    const existing = buckets.get(key);
    if (existing) {
      buckets.set(key, {
        ...existing,
        count: existing.count + count,
      });
    } else {
      buckets.set(key, {
        platform: event.platform,
        contentType: event.contentType,
        count,
        ...(isRedirect ? { isRedirect: true } : {}),
      });
    }
  }

  async function flush(): Promise<number> {
    clearScheduledFlush();
    if (buckets.size === 0) return 0;

    const batch = [...buckets.values()];
    buckets.clear();

    if (options.onItemsHidden) {
      for (const item of batch) {
        if (item.isRedirect === true || item.contentType === 'redirect') {
          continue;
        }
        try {
          options.onItemsHidden({
            type: 'ITEMS_HIDDEN',
            platform: item.platform,
            contentType: item.contentType,
            count: item.count,
          });
        } catch (err) {
          console.error('[FocusLayer] onItemsHidden callback failed:', err);
        }
      }
    }

    try {
      const response: unknown = await sendBatch(batch);
      if (
        typeof response === 'object' &&
        response !== null &&
        'ok' in response &&
        response.ok === false
      ) {
        return 0;
      }
      return batch.length;
    } catch {
      // Drop silently if extension context invalidated or background unavailable.
      return 0;
    }
  }

  function record(event: AnalyticsBatchEvent): void {
    addToBucket(event);
    scheduleFlush();
  }

  async function recordImmediate(event: AnalyticsBatchEvent): Promise<void> {
    addToBucket(event);
    await flush();
  }

  const handleVisibilityChange = (): void => {
    if (doc.visibilityState === 'hidden') {
      void flush();
    }
  };

  const handlePageHide = (): void => {
    void flush();
  };

  function start(): void {
    if (started) return;
    started = true;
    scheduleFlush();
    doc.addEventListener('visibilitychange', handleVisibilityChange);
    win.addEventListener('pagehide', handlePageHide);
  }

  function stop(): void {
    if (!started) return;
    started = false;
    clearScheduledFlush();
    doc.removeEventListener('visibilitychange', handleVisibilityChange);
    win.removeEventListener('pagehide', handlePageHide);
    void flush();
  }

  return {
    record,
    recordImmediate,
    flush,
    start,
    stop,
    getPendingCount: () => buckets.size,
  };
}

export type AnalyticsBuffer = ReturnType<typeof createAnalyticsBuffer>;
