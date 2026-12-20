// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnalyticsBuffer } from '../analyticsBuffer.ts';

describe('analyticsBuffer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('aggregates events and flushes lazily via timeout without firing while idle', async () => {
    const sendBatch = vi.fn(async () => ({ ok: true, data: undefined }));
    const buffer = createAnalyticsBuffer({
      flushIntervalMs: 5000,
      sendBatch,
    });
    buffer.start();

    // Idle interval must not fire
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sendBatch).not.toHaveBeenCalled();

    buffer.record({ platform: 'youtube', contentType: 'shorts', count: 2 });
    buffer.record({ platform: 'youtube', contentType: 'shorts', count: 3 });
    buffer.record({ platform: 'youtube', contentType: 'shorts', count: 0 });
    buffer.record({
      platform: 'youtube',
      contentType: 'shorts',
      count: Number.NaN,
    });
    buffer.record({
      platform: 'youtube',
      contentType: 'redirect',
      count: 1,
      isRedirect: true,
    });

    expect(buffer.getPendingCount()).toBe(2);

    await vi.advanceTimersByTimeAsync(5000);
    expect(sendBatch).toHaveBeenCalledTimes(1);
    expect(sendBatch).toHaveBeenCalledWith([
      { platform: 'youtube', contentType: 'shorts', count: 5 },
      {
        platform: 'youtube',
        contentType: 'redirect',
        count: 1,
        isRedirect: true,
      },
    ]);
    expect(buffer.getPendingCount()).toBe(0);

    buffer.stop();
  });

  it('flushes on visibilitychange hidden, pagehide, recordImmediate, and stop', async () => {
    const sendBatch = vi.fn(async () => ({ ok: true, data: undefined }));
    const buffer = createAnalyticsBuffer({
      flushIntervalMs: 10_000,
      sendBatch,
    });
    buffer.start();

    buffer.record({ platform: 'reddit', contentType: 'ads', count: 1 });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(sendBatch).toHaveBeenCalledTimes(1));

    buffer.record({ platform: 'x', contentType: 'recommendations', count: 2 });
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => expect(sendBatch).toHaveBeenCalledTimes(2));

    await buffer.recordImmediate({
      platform: 'youtube',
      contentType: 'redirect',
      count: 1,
      isRedirect: true,
    });
    expect(sendBatch).toHaveBeenCalledTimes(3);

    buffer.record({ platform: 'instagram', contentType: 'reels', count: 4 });
    buffer.stop();
    await vi.waitFor(() => expect(sendBatch).toHaveBeenCalledTimes(4));
  });

  it('returns 0 when sendBatch resolves with ok:false or throws', async () => {
    const failingResult = vi.fn(async () => ({
      ok: false,
      error: 'STORAGE_ERROR',
      message: 'nope',
    }));
    const buf1 = createAnalyticsBuffer({ sendBatch: failingResult });
    buf1.record({ platform: 'youtube', contentType: 'shorts', count: 1 });
    expect(await buf1.flush()).toBe(0);

    const throwing = vi.fn(async () => {
      throw new Error('Context invalidated');
    });
    const buf2 = createAnalyticsBuffer({ sendBatch: throwing });
    buf2.record({ platform: 'youtube', contentType: 'shorts', count: 1 });
    expect(await buf2.flush()).toBe(0);
  });

  it('still calls sendBatch when onItemsHidden throws', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sendBatch = vi.fn(async () => ({ ok: true, data: undefined }));
    const buffer = createAnalyticsBuffer({
      sendBatch,
      onItemsHidden: () => {
        throw new Error('subscriber failed');
      },
    });

    buffer.record({ platform: 'youtube', contentType: 'shorts', count: 2 });
    expect(await buffer.flush()).toBe(1);
    expect(sendBatch).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
