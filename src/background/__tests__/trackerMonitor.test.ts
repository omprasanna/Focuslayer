import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStorageStore } from '../../storage/store.ts';
import { createTrackerMonitor } from '../trackerMonitor.ts';

describe('trackerMonitor', () => {
  let store: ReturnType<typeof createStorageStore>;
  const now = new Date(2026, 11, 20, 14, 0, 0);

  beforeEach(async () => {
    fakeBrowser.reset();
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(now);
  });

  it('detects third-party trackers & tracking params, resets on navigation, flushes to storage, and clears on close', async () => {
    const monitor = createTrackerMonitor({
      store,
      now: () => now,
      flushDelayMs: 60_000,
    });
    await monitor.refreshConfig();

    monitor.handleBeforeRequest({
      tabId: 12,
      type: 'main_frame',
      url: 'https://news.example.com/story?utm_source=feed&fbclid=xyz',
    });
    monitor.handleBeforeRequest({
      tabId: 12,
      type: 'script',
      url: 'https://www.googletagmanager.com/gtm.js',
      initiator: 'https://news.example.com',
    });
    monitor.handleBeforeRequest({
      tabId: 12,
      type: 'image',
      url: 'https://stats.g.doubleclick.net/pixel.gif',
      initiator: 'https://news.example.com',
    });

    const snap = monitor.getTabSnapshot(12);
    expect(snap).toMatchObject({
      tabId: 12,
      siteDomain: 'news.example.com',
      totalRequests: 2,
      blockedRequests: 0,
      trackingParamsFound: ['fbclid', 'utm_source'],
    });
    expect(snap?.trackers).toHaveLength(2);

    await monitor.flush(now);
    const log = await store.getTrackerLog();
    expect(log['2026-12-20:news.example.com']).toMatchObject({
      siteDomain: 'news.example.com',
      totalDetections: 2,
      blockedDetections: 0,
      trackingParamsDetected: 2,
      byCategory: {
        advertising: 1,
        analytics: 1,
        social: 0,
        session_replay: 0,
        fingerprinting: 0,
      },
    });

    // Main-frame navigation resets tab snapshot cleanly
    monitor.handleBeforeRequest({
      tabId: 12,
      type: 'main_frame',
      url: 'https://clean.example.org/',
    });
    expect(monitor.getTabSnapshot(12)?.totalRequests).toBe(0);

    // Tab removal clears snapshot
    monitor.handleTabRemoved(12);
    expect(monitor.getTabSnapshot(12)).toBeNull();
  });

  it('tracks blocked state when blockDetectedTrackers=true and skips requests when disabled', async () => {
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      trackingMonitor: {
        enabled: true,
        blockDetectedTrackers: true,
        stripTrackingParams: true,
      },
    });

    const monitor = createTrackerMonitor({
      store,
      now: () => now,
      flushDelayMs: 60_000,
    });
    await monitor.refreshConfig();

    monitor.handleBeforeRequest({
      tabId: 5,
      type: 'script',
      url: 'https://static.hotjar.com/c/hotjar.js',
      initiator: 'https://shop.example.com',
    });
    expect(monitor.getTabSnapshot(5)?.blockedRequests).toBe(1);
    await monitor.flush(now);
    expect(
      (await store.getTrackerLog())['2026-12-20:shop.example.com']
        ?.blockedDetections,
    ).toBe(1);

    // Disable monitoring -> subsequent requests ignored
    await store.saveSettings({
      ...(await store.getSettings()),
      trackingMonitor: {
        enabled: false,
        blockDetectedTrackers: false,
        stripTrackingParams: false,
      },
    });
    await monitor.refreshConfig();
    monitor.handleBeforeRequest({
      tabId: 5,
      type: 'script',
      url: 'https://cdn.fpjs.io/v3',
      initiator: 'https://shop.example.com',
    });
    expect(monitor.getTabSnapshot(5)?.totalRequests).toBe(1);
  });

  it('hydrates persisted config lazily on cold wakeup before handling requests', async () => {
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      trackingMonitor: {
        enabled: true,
        blockDetectedTrackers: true,
        stripTrackingParams: false,
      },
    });

    // Simulate MV3 service worker wakeup where refreshConfig() was not awaited yet
    const coldMonitor = createTrackerMonitor({
      store,
      now: () => now,
      flushDelayMs: 60_000,
    });

    coldMonitor.handleBeforeRequest({
      tabId: 42,
      type: 'script',
      url: 'https://static.hotjar.com/c/hotjar.js',
      initiator: 'https://shop.example.com',
    });

    await new Promise((resolve) => setTimeout(resolve, 25));

    const snap = coldMonitor.getTabSnapshot(42);
    expect(snap).toMatchObject({
      tabId: 42,
      totalRequests: 1,
      blockedRequests: 1,
    });
  });
});
