import { browser, type Browser } from 'wxt/browser';
import { broadcastEvent } from '../messaging/bus.ts';
import { getLocalDateKey } from '../storage/defaults.ts';
import { createSerialQueue } from '../utils/serialQueue.ts';
import { extractRegistrableHost } from '../utils/domainMatcher.ts';
import {
  storageStore as defaultStorageStore,
  type StorageAreaLike,
  type StorageStore,
} from '../storage/store.ts';
import type { DailySiteLimit, PlatformId } from '../types/index.ts';
import {
  ALARM_TIME_TRACKER,
  BG_TRACKER_STATE_KEY,
  PLATFORM_URL_PATTERNS,
  resolvePlatformFromUrl,
} from './constants.ts';

export interface TrackerCheckpoint {
  activeTabId: number | null;
  activeWindowId: number | null;
  platform: PlatformId | null;
  domain: string | null;
  startedAtMs: number | null;
  windowFocused: boolean;
  limitNotifiedDateByPlatform: Partial<Record<PlatformId, string>>;
}

export interface TimeTrackerOptions {
  store?: StorageStore;
  storageArea?: StorageAreaLike;
  maxElapsedPerTickSeconds?: number;
  notifyDailyLimit?: (
    platform: PlatformId,
    limitMinutes: number,
    activeTabId?: number | null,
  ) => Promise<void>;
}

const DEFAULT_CHECKPOINT: TrackerCheckpoint = {
  activeTabId: null,
  activeWindowId: null,
  platform: null,
  domain: null,
  startedAtMs: null,
  windowFocused: false,
  limitNotifiedDateByPlatform: {},
};

function startOfLocalDayMs(date: Date): number {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    0,
    0,
    0,
    0,
  ).getTime();
}

function getWindowIdNone(): number {
  return typeof browser.windows?.WINDOW_ID_NONE === 'number'
    ? browser.windows.WINDOW_ID_NONE
    : -1;
}

function parseCheckpoint(raw: unknown): TrackerCheckpoint {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_CHECKPOINT, limitNotifiedDateByPlatform: {} };
  }
  const obj = raw as Record<string, unknown>;
  const notifiedRaw = obj['limitNotifiedDateByPlatform'];
  const limitNotifiedDateByPlatform: Partial<Record<PlatformId, string>> = {};
  if (typeof notifiedRaw === 'object' && notifiedRaw !== null) {
    for (const [k, v] of Object.entries(notifiedRaw)) {
      if (typeof v === 'string') {
        limitNotifiedDateByPlatform[k as PlatformId] = v;
      }
    }
  }

  return {
    activeTabId: typeof obj['activeTabId'] === 'number' ? obj['activeTabId'] : null,
    activeWindowId:
      typeof obj['activeWindowId'] === 'number' ? obj['activeWindowId'] : null,
    platform: typeof obj['platform'] === 'string' ? (obj['platform'] as PlatformId) : null,
    domain: typeof obj['domain'] === 'string' ? obj['domain'] : null,
    startedAtMs: typeof obj['startedAtMs'] === 'number' ? obj['startedAtMs'] : null,
    windowFocused: obj['windowFocused'] === true,
    limitNotifiedDateByPlatform,
  };
}

function isLimitReached(limit: DailySiteLimit): boolean {
  return (
    limit.enabled && limit.usedSecondsToday >= limit.dailyLimitMinutes * 60
  );
}

/**
 * Stateless, MV3 sleep/wake-safe active-tab time tracker. Persists active
 * session checkpoints in `storage.local` under `fl_bg:tracker` and flushes
 * elapsed seconds on tab/window events and 1-minute `alarms` ticks.
 */
export function createTimeTracker(options: TimeTrackerOptions = {}) {
  const store = options.store ?? defaultStorageStore;
  const storageArea = options.storageArea ?? browser.storage.local;
  const maxElapsedPerTickSeconds = options.maxElapsedPerTickSeconds ?? 90;
  const exclusive = createSerialQueue();

  const notifyDailyLimit =
    options.notifyDailyLimit ??
    (async (
      platform: PlatformId,
      limitMinutes: number,
      _activeTabId?: number | null,
    ) => {
      await broadcastEvent(
        'DAILY_LIMIT_REACHED',
        { platform, limitMinutes },
        {
          urlPatterns: PLATFORM_URL_PATTERNS[platform],
          includeRuntime: true,
        },
      );
    });

  async function readCheckpoint(): Promise<TrackerCheckpoint> {
    const raw = await storageArea.get(BG_TRACKER_STATE_KEY);
    return parseCheckpoint(raw[BG_TRACKER_STATE_KEY]);
  }

  async function writeCheckpoint(checkpoint: TrackerCheckpoint): Promise<void> {
    await storageArea.set({ [BG_TRACKER_STATE_KEY]: checkpoint });
  }

  async function recordVisitIfEnabled(
    domain: string | null,
    prevDomain: string | null,
    focused: boolean,
    now: Date,
  ): Promise<void> {
    if (!focused || domain === null || domain === prevDomain) return;
    const settings = await store.getSettings();
    if (settings.trackBrowserWideUsage === false) return;
    await store.recordDomainUsage(domain, 0, true, now);
  }

  async function flushElapsed(
    now: Date = new Date(),
  ): Promise<{ checkpoint: TrackerCheckpoint; deltaSeconds: number }> {
    const checkpoint = await readCheckpoint();
    const dateKey = getLocalDateKey(now);

    // Ensure stale previous-day usage is reset before crediting today's seconds.
    await store.resetStaleDailyLimits(now);

    let deltaSeconds = 0;
    const isTrackingAnything =
      checkpoint.platform !== null || checkpoint.domain !== null;
    if (
      checkpoint.windowFocused &&
      isTrackingAnything &&
      checkpoint.startedAtMs !== null
    ) {
      const effectiveStartMs = Math.max(
        checkpoint.startedAtMs,
        startOfLocalDayMs(now),
      );
      const rawDelta = Math.floor((now.getTime() - effectiveStartMs) / 1000);
      deltaSeconds = Math.max(0, Math.min(rawDelta, maxElapsedPerTickSeconds));

      if (deltaSeconds > 0) {
        if (checkpoint.domain !== null) {
          const settings = await store.getSettings();
          if (settings.trackBrowserWideUsage !== false) {
            await store.recordDomainUsage(
              checkpoint.domain,
              deltaSeconds,
              false,
              now,
            );
          }
        }

        if (checkpoint.platform !== null) {
          const updatedLimit = await store.incrementSiteUsage(
            checkpoint.platform,
            deltaSeconds,
            now,
          );
          checkpoint.startedAtMs = now.getTime();

          if (isLimitReached(updatedLimit)) {
            const alreadyNotified =
              checkpoint.limitNotifiedDateByPlatform[updatedLimit.platform] ===
              dateKey;
            if (!alreadyNotified) {
              checkpoint.limitNotifiedDateByPlatform[updatedLimit.platform] =
                dateKey;
              await writeCheckpoint(checkpoint);
              await notifyDailyLimit(
                updatedLimit.platform,
                updatedLimit.dailyLimitMinutes,
                checkpoint.activeTabId,
              );
            }
          }
        } else {
          checkpoint.startedAtMs = now.getTime();
        }
      } else if (checkpoint.startedAtMs < startOfLocalDayMs(now)) {
        checkpoint.startedAtMs = now.getTime();
      }
    }

    await writeCheckpoint(checkpoint);
    return { checkpoint, deltaSeconds };
  }

  async function checkAndEnforceLimitForTab(
    platform: PlatformId,
    tabId: number | null,
    now: Date = new Date(),
  ): Promise<boolean> {
    const limits = await store.resetStaleDailyLimits(now);
    const limit = limits[platform];
    if (!isLimitReached(limit)) return false;

    const checkpoint = await readCheckpoint();
    checkpoint.limitNotifiedDateByPlatform[platform] = getLocalDateKey(now);
    await writeCheckpoint(checkpoint);

    await notifyDailyLimit(platform, limit.dailyLimitMinutes, tabId);
    return true;
  }

  async function checkAndEnforceLimitForPlatform(
    platform: PlatformId,
    now: Date = new Date(),
  ): Promise<boolean> {
    const checkpoint = await readCheckpoint();
    const targetTabId =
      checkpoint.platform === platform ? checkpoint.activeTabId : null;
    return checkAndEnforceLimitForTab(platform, targetTabId, now);
  }

  async function handleTabActivated(
    tabId: number,
    windowId: number,
    now: Date = new Date(),
  ): Promise<void> {
    const { checkpoint } = await flushElapsed(now);

    let tabUrl: string | undefined;
    try {
      const tab = await browser.tabs.get(tabId);
      tabUrl = tab?.url;
    } catch {
      tabUrl = undefined;
    }

    let focused = checkpoint.windowFocused;
    try {
      const win = await browser.windows.get(windowId);
      if (typeof win?.focused === 'boolean') {
        focused = win.focused;
      }
    } catch {
      // Keep existing focus state when windows.get is unavailable.
    }

    const platform = resolvePlatformFromUrl(tabUrl);
    const domain = extractRegistrableHost(tabUrl);
    const next: TrackerCheckpoint = {
      ...checkpoint,
      activeTabId: tabId,
      activeWindowId: windowId,
      platform,
      domain,
      windowFocused: focused,
      startedAtMs:
        focused && (platform !== null || domain !== null)
          ? now.getTime()
          : null,
    };
    await writeCheckpoint(next);
    await recordVisitIfEnabled(domain, checkpoint.domain, focused, now);

    if (platform !== null) {
      await checkAndEnforceLimitForTab(platform, tabId, now);
    }
  }

  async function handleTabUpdated(
    tabId: number,
    changeInfo: Browser.tabs.OnUpdatedInfo,
    tab: Browser.tabs.Tab,
    now: Date = new Date(),
  ): Promise<void> {
    const urlChanged = typeof changeInfo.url === 'string';
    const completed = changeInfo.status === 'complete';
    if (!urlChanged && !completed) return;

    const { checkpoint } = await flushElapsed(now);
    const resolvedUrl = changeInfo.url ?? tab.url;
    const nextPlatform = resolvePlatformFromUrl(resolvedUrl);
    const nextDomain = extractRegistrableHost(resolvedUrl);

    if (checkpoint.activeTabId !== tabId) {
      if (completed && nextPlatform !== null && tab.active) {
        await checkAndEnforceLimitForTab(nextPlatform, tabId, now);
      }
      return;
    }

    const next: TrackerCheckpoint = {
      ...checkpoint,
      platform: nextPlatform,
      domain: nextDomain,
      startedAtMs:
        checkpoint.windowFocused &&
        (nextPlatform !== null || nextDomain !== null)
          ? now.getTime()
          : null,
    };
    await writeCheckpoint(next);
    await recordVisitIfEnabled(
      nextDomain,
      checkpoint.domain,
      checkpoint.windowFocused,
      now,
    );

    if (nextPlatform !== null) {
      await checkAndEnforceLimitForTab(nextPlatform, tabId, now);
    }
  }

  async function handleTabRemoved(
    tabId: number,
    now: Date = new Date(),
  ): Promise<void> {
    const { checkpoint } = await flushElapsed(now);
    if (checkpoint.activeTabId !== tabId) return;

    await writeCheckpoint({
      ...checkpoint,
      activeTabId: null,
      platform: null,
      domain: null,
      startedAtMs: null,
    });
  }

  async function handleWindowFocusChanged(
    windowId: number,
    now: Date = new Date(),
  ): Promise<void> {
    const { checkpoint } = await flushElapsed(now);
    const windowIdNone = getWindowIdNone();

    if (windowId === windowIdNone || windowId < 0) {
      await writeCheckpoint({
        ...checkpoint,
        windowFocused: false,
        startedAtMs: null,
      });
      return;
    }

    let activeTab: Browser.tabs.Tab | undefined;
    try {
      const tabs = await browser.tabs.query({ active: true, windowId });
      activeTab = tabs[0];
    } catch {
      activeTab = undefined;
    }

    const platform = resolvePlatformFromUrl(activeTab?.url);
    const domain = extractRegistrableHost(activeTab?.url);
    await writeCheckpoint({
      ...checkpoint,
      activeWindowId: windowId,
      activeTabId: typeof activeTab?.id === 'number' ? activeTab.id : null,
      platform,
      domain,
      windowFocused: true,
      startedAtMs:
        platform !== null || domain !== null ? now.getTime() : null,
    });
    await recordVisitIfEnabled(domain, checkpoint.domain, true, now);

    if (platform !== null) {
      await checkAndEnforceLimitForTab(
        platform,
        typeof activeTab?.id === 'number' ? activeTab.id : null,
        now,
      );
    }
  }

  async function syncFromBrowserState(now: Date = new Date()): Promise<void> {
    const checkpoint = await readCheckpoint();
    let focusedWin: Browser.windows.Window | undefined;
    try {
      focusedWin = await browser.windows.getLastFocused({ populate: true });
    } catch {
      focusedWin = undefined;
    }

    const focused = focusedWin?.focused === true;
    const activeTab = focusedWin?.tabs?.find((tab) => tab.active);
    const platform = focused ? resolvePlatformFromUrl(activeTab?.url) : null;
    const domain = focused ? extractRegistrableHost(activeTab?.url) : null;

    await writeCheckpoint({
      ...checkpoint,
      activeWindowId:
        typeof focusedWin?.id === 'number' ? focusedWin.id : null,
      activeTabId: typeof activeTab?.id === 'number' ? activeTab.id : null,
      platform,
      domain,
      windowFocused: focused,
      startedAtMs:
        focused && (platform !== null || domain !== null)
          ? now.getTime()
          : null,
    });
    await recordVisitIfEnabled(domain, checkpoint.domain, focused, now);

    if (platform !== null) {
      await checkAndEnforceLimitForTab(
        platform,
        typeof activeTab?.id === 'number' ? activeTab.id : null,
        now,
      );
    }
  }

  async function handleTickAlarm(now: Date = new Date()): Promise<void> {
    const { checkpoint } = await flushElapsed(now);
    if (
      checkpoint.windowFocused &&
      (checkpoint.platform !== null || checkpoint.domain !== null)
    ) {
      return;
    }
    await syncFromBrowserState(now);
  }

  async function resetMidnight(now: Date = new Date()): Promise<void> {
    await store.resetStaleDailyLimits(now);
    const checkpoint = await readCheckpoint();
    await writeCheckpoint({
      ...checkpoint,
      limitNotifiedDateByPlatform: {},
      startedAtMs:
        checkpoint.windowFocused &&
        (checkpoint.platform !== null || checkpoint.domain !== null)
          ? now.getTime()
          : null,
    });
  }

  async function ensureAlarm(): Promise<void> {
    await browser.alarms.create(ALARM_TIME_TRACKER, { periodInMinutes: 1 });
  }

  return {
    readCheckpoint,
    flushElapsed: exclusive(flushElapsed),
    checkAndEnforceLimitForTab: exclusive(checkAndEnforceLimitForTab),
    checkAndEnforceLimitForPlatform: exclusive(checkAndEnforceLimitForPlatform),
    handleTabActivated: exclusive(handleTabActivated),
    handleTabUpdated: exclusive(handleTabUpdated),
    handleTabRemoved: exclusive(handleTabRemoved),
    handleWindowFocusChanged: exclusive(handleWindowFocusChanged),
    syncFromBrowserState: exclusive(syncFromBrowserState),
    handleTickAlarm: exclusive(handleTickAlarm),
    resetMidnight: exclusive(resetMidnight),
    ensureAlarm,
  };
}

export type TimeTracker = ReturnType<typeof createTimeTracker>;
