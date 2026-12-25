import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStorageStore } from '../../storage/store.ts';
import { ALARM_TIME_TRACKER, resolvePlatformFromUrl } from '../constants.ts';
import { createTimeTracker } from '../timeTracker.ts';

describe('timeTracker', () => {
  let store: ReturnType<typeof createStorageStore>;

  beforeEach(async () => {
    fakeBrowser.reset();
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date(2026, 11, 20, 10, 0, 0));
  });

  it('resolves supported platform URLs and ignores unsupported schemes/domains', () => {
    expect(resolvePlatformFromUrl('https://www.youtube.com/watch?v=123')).toBe('youtube');
    expect(resolvePlatformFromUrl('https://twitter.com/home')).toBe('x');
    expect(resolvePlatformFromUrl('https://x.com/explore')).toBe('x');
    expect(resolvePlatformFromUrl('https://old.reddit.com/r/typescript')).toBe('reddit');
    expect(resolvePlatformFromUrl('https://www.instagram.com/reels/abc')).toBe('instagram');
    expect(resolvePlatformFromUrl('https://www.facebook.com/')).toBe('facebook');
    expect(resolvePlatformFromUrl('https://www.linkedin.com/jobs/')).toBe('linkedin');
    expect(resolvePlatformFromUrl('https://www.tiktok.com/@user/video/1')).toBe('tiktok');
    expect(resolvePlatformFromUrl('https://example.com/')).toBeNull();
    expect(resolvePlatformFromUrl('chrome://extensions')).toBeNull();
    expect(resolvePlatformFromUrl(undefined)).toBeNull();
  });

  it('tracks active focused tab duration across SW sleep/wake restarts and pauses on blur', async () => {
    const win = await fakeBrowser.windows.create({ focused: true });
    if (!win?.id) throw new Error('Expected test window');
    const ytTab = await fakeBrowser.tabs.create({
      windowId: win.id,
      url: 'https://www.youtube.com/feed/subscriptions',
      active: true,
    });
    const docsTab = await fakeBrowser.tabs.create({
      windowId: win.id,
      url: 'https://example.com/docs',
      active: false,
    });

    const t0 = new Date(2026, 11, 20, 10, 0, 0);
    const trackerBeforeSleep = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
    });
    await trackerBeforeSleep.ensureAlarm();
    const alarm = await fakeBrowser.alarms.get(ALARM_TIME_TRACKER);
    expect(alarm?.periodInMinutes).toBe(1);

    await trackerBeforeSleep.handleTabActivated(ytTab.id!, win.id!, t0);

    // Simulate MV3 service worker restart by creating a brand-new tracker instance
    const t1 = new Date(2026, 11, 20, 10, 1, 0);
    const trackerAfterWake = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
    });
    await trackerAfterWake.handleTickAlarm(t1);

    let limits = await store.getLimits(t1);
    expect(limits.youtube.usedSecondsToday).toBe(60);

    // Blur window -> elapsed time while unfocused must NOT accrue
    await trackerAfterWake.handleWindowFocusChanged(
      fakeBrowser.windows.WINDOW_ID_NONE,
      new Date(2026, 11, 20, 10, 1, 30),
    );
    limits = await store.getLimits(t1);
    expect(limits.youtube.usedSecondsToday).toBe(90);

    await trackerAfterWake.handleTickAlarm(new Date(2026, 11, 20, 10, 5, 0));
    limits = await store.getLimits(t1);
    expect(limits.youtube.usedSecondsToday).toBe(90);

    // Switch to unsupported domain -> no additional YouTube time
    await trackerAfterWake.handleTabActivated(
      docsTab.id!,
      win.id!,
      new Date(2026, 11, 20, 10, 6, 0),
    );
    await trackerAfterWake.handleTickAlarm(new Date(2026, 11, 20, 10, 7, 0));
    limits = await store.getLimits(t1);
    expect(limits.youtube.usedSecondsToday).toBe(90);
  });

  it('enforces Daily Site Limit and notifies content script when budget is reached', async () => {
    const notifyDailyLimit = vi.fn(async () => {});
    const t0 = new Date(2026, 11, 20, 12, 0, 0);
    await store.updateSiteLimit('instagram', 1, true, t0); // 60s daily budget

    const win = await fakeBrowser.windows.create({ focused: true });
    if (!win?.id) throw new Error('Expected test window');
    const igTab = await fakeBrowser.tabs.create({
      windowId: win.id,
      url: 'https://www.instagram.com/',
      active: true,
    });

    const tracker = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
      notifyDailyLimit,
    });

    await tracker.handleTabActivated(igTab.id!, win.id!, t0);
    expect(notifyDailyLimit).not.toHaveBeenCalled();

    // Advance 65 seconds -> crosses 60s budget
    await tracker.handleTickAlarm(new Date(2026, 11, 20, 12, 1, 5));
    expect(notifyDailyLimit).toHaveBeenCalledWith('instagram', 1, igTab.id);

    const limits = await store.getLimits(t0);
    expect(limits.instagram.usedSecondsToday).toBe(65);
  });

  it('caps hibernation spikes and clamps elapsed time cleanly across midnight rollover', async () => {
    const win = await fakeBrowser.windows.create({ focused: true });
    if (!win?.id) throw new Error('Expected test window');
    const redditTab = await fakeBrowser.tabs.create({
      windowId: win.id,
      url: 'https://www.reddit.com/',
      active: true,
    });

    const tracker = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
      maxElapsedPerTickSeconds: 120,
    });

    // Active before midnight at 23:59:30 on Dec 20
    const beforeMidnight = new Date(2026, 11, 20, 23, 59, 30);
    await tracker.handleTabActivated(redditTab.id!, win.id!, beforeMidnight);

    // Tick fires at 00:00:20 on Dec 21 -> only 20s credited to Dec 21 (NOT 50s!)
    const afterMidnight = new Date(2026, 11, 21, 0, 0, 20);
    await tracker.flushElapsed(afterMidnight);

    const limitsAfterMidnight = await store.getLimits(afterMidnight);
    expect(limitsAfterMidnight.reddit.usedSecondsToday).toBe(20);

    // Simulate 3-hour sleep -> capped to maxElapsedPerTickSeconds (120s)
    const afterSleep = new Date(2026, 11, 21, 3, 0, 20);
    await tracker.flushElapsed(afterSleep);

    const limitsAfterSleep = await store.getLimits(afterSleep);
    expect(limitsAfterSleep.reddit.usedSecondsToday).toBe(140);
  });

  it('notifies only once per day on repeated ticks after daily limit is reached', async () => {
    const notifyDailyLimit = vi.fn(async () => {});
    const t0 = new Date(2026, 11, 20, 12, 0, 0);
    await store.updateSiteLimit('instagram', 1, true, t0);

    const win = await fakeBrowser.windows.create({ focused: true });
    if (!win?.id) throw new Error('Expected test window');
    const igTab = await fakeBrowser.tabs.create({
      windowId: win.id,
      url: 'https://www.instagram.com/',
      active: true,
    });

    const tracker = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
      notifyDailyLimit,
    });

    await tracker.handleTabActivated(igTab.id!, win.id!, t0);
    await tracker.handleTickAlarm(new Date(2026, 11, 20, 12, 1, 5));
    await tracker.handleTickAlarm(new Date(2026, 11, 20, 12, 2, 5));
    await tracker.handleTickAlarm(new Date(2026, 11, 20, 12, 3, 5));

    expect(notifyDailyLimit).toHaveBeenCalledTimes(1);
  });

  it('serializes overlapping tab and window events so elapsed seconds are not double-counted', async () => {
    const win = await fakeBrowser.windows.create({ focused: true });
    if (!win?.id) throw new Error('Expected test window');
    const ytTab = await fakeBrowser.tabs.create({
      windowId: win.id,
      url: 'https://www.youtube.com/',
      active: true,
    });

    const tracker = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
    });

    const t0 = new Date(2026, 11, 20, 14, 0, 0);
    await tracker.handleTabActivated(ytTab.id!, win.id!, t0);

    const t1 = new Date(2026, 11, 20, 14, 0, 30);
    await Promise.all([
      tracker.handleTabActivated(ytTab.id!, win.id!, t1),
      tracker.handleWindowFocusChanged(win.id!, t1),
    ]);

    const t2 = new Date(2026, 11, 20, 14, 1, 0);
    await tracker.handleTickAlarm(t2);

    const limits = await store.getLimits(t2);
    expect(limits.youtube.usedSecondsToday).toBe(60);
  });

  it('tracks browser-wide active tab time and visits across arbitrary domains and respects opt-out', async () => {
    const win = await fakeBrowser.windows.create({ focused: true });
    if (!win?.id) throw new Error('Expected test window');
    const ghTab = await fakeBrowser.tabs.create({
      windowId: win.id,
      url: 'https://github.com/org/repo',
      active: true,
    });
    const wikiTab = await fakeBrowser.tabs.create({
      windowId: win.id,
      url: 'https://en.wikipedia.org/wiki/Focus',
      active: false,
    });

    const tracker = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
    });

    const t0 = new Date(2026, 11, 20, 15, 0, 0);
    await tracker.handleTabActivated(ghTab.id!, win.id!, t0);
    await tracker.handleTickAlarm(new Date(2026, 11, 20, 15, 1, 0)); // +60s github.com

    await tracker.handleTabActivated(
      wikiTab.id!,
      win.id!,
      new Date(2026, 11, 20, 15, 1, 30),
    ); // +30s github.com, visit wikipedia.org
    await tracker.handleTickAlarm(new Date(2026, 11, 20, 15, 2, 0)); // +30s en.wikipedia.org

    // Opt out of browser-wide usage tracking -> no new seconds/visits recorded
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      trackBrowserWideUsage: false,
    });
    await tracker.handleTickAlarm(new Date(2026, 11, 20, 15, 3, 0));

    const usage = await store.getWebUsage();
    expect(usage['2026-12-20:github.com']).toMatchObject({
      domain: 'github.com',
      seconds: 90,
      visits: 1,
    });
    expect(usage['2026-12-20:en.wikipedia.org']).toMatchObject({
      domain: 'en.wikipedia.org',
      seconds: 30,
      visits: 1,
    });
  });
});
