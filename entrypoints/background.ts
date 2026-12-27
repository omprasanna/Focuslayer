import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import {
  ALARM_MIDNIGHT_MAINTENANCE,
  ALARM_POMODORO_BADGE_TICK,
  ALARM_POMODORO_PHASE_END,
  ALARM_SCHEDULE_BOUNDARY,
  ALARM_SITE_UNLOCK_EXPIRY,
  ALARM_TIME_TRACKER,
  PORTABLE_LOCAL_SYNC_KEYS,
  createAnalyticsEngine,
  createBlocklistEngine,
  createFocusScheduler,
  createPiiMonitor,
  createPomodoroEngine,
  createSyncEngine,
  createThreatMonitor,
  createTimeTracker,
  createTrackerMonitor,
  registerBackgroundMessageRouter,
} from '../src/background/index.ts';
import { broadcastEvent } from '../src/messaging/bus.ts';
import { storageStore } from '../src/storage/store.ts';

function runSafely(label: string, task: () => Promise<unknown>): void {
  void task().catch((err) => {
    console.error('[FocusLayer]', label, err);
  });
}

export default defineBackground(() => {
  const analytics = createAnalyticsEngine({ store: storageStore });
  const threatMonitor = createThreatMonitor({ store: storageStore });
  const piiMonitor = createPiiMonitor({ store: storageStore });
  const blocklistEngine = createBlocklistEngine({
    store: storageStore,
    onThreatBlocked: (payload) => {
      threatMonitor.recordNavigationThreatBlock(payload);
    },
  });
  const timeTracker = createTimeTracker({ store: storageStore });
  const trackerMonitor = createTrackerMonitor({ store: storageStore });
  const scheduler = createFocusScheduler({
    store: storageStore,
    onSyncBlocklist: () => blocklistEngine.syncRules(),
  });
  const pomodoro = createPomodoroEngine({
    store: storageStore,
    onStateChanged: async () => {
      await blocklistEngine.syncRules();
      const effectiveState = await storageStore.getEffectiveState({
        now: new Date(),
      });
      await broadcastEvent('STATE_UPDATED', { effectiveState });
    },
  });
  const syncEngine = createSyncEngine({
    store: storageStore,
    onAppliedRemote: async () => {
      const now = new Date();
      await scheduler.evaluateSchedules(now);
      await analytics.scheduleMidnightAlarm(now);
      await trackerMonitor.refreshConfig();
      await threatMonitor.refreshConfig();
      await piiMonitor.refreshConfig();
      await blocklistEngine.syncRules();
      const effectiveState = await storageStore.getEffectiveState({ now });
      await broadcastEvent('STATE_UPDATED', { effectiveState });
    },
  });

  async function bootstrap(): Promise<void> {
    const now = new Date();
    await storageStore.initializeStorage(now);
    const results = await Promise.allSettled([
      trackerMonitor.refreshConfig(),
      threatMonitor.refreshConfig(),
      piiMonitor.refreshConfig(),
      blocklistEngine.syncRules(),
      timeTracker.ensureAlarm(),
      timeTracker.syncFromBrowserState(now),
      scheduler.evaluateSchedules(now),
      pomodoro.syncRuntime(now),
      analytics.scheduleMidnightAlarm(now),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error('[FocusLayer] bootstrap task failed', result.reason);
      }
    }
  }

  // Register ALL event listeners synchronously at the top level for MV3 wakeups.
  registerBackgroundMessageRouter({
    store: storageStore,
    analytics,
    scheduler,
    timeTracker,
    blocklistEngine,
    pomodoro,
    trackerMonitor,
    threatMonitor,
    piiMonitor,
    syncEngine,
  });

  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync') {
      runSafely('syncEngine.onSyncChanged', () =>
        syncEngine.handleSyncStorageChanged(changes, areaName),
      );
      return;
    }
    if (areaName === 'local' && !syncEngine.isInternalWrite()) {
      const hasPortableChange = Object.keys(changes).some((k) =>
        PORTABLE_LOCAL_SYNC_KEYS.has(k),
      );
      if (hasPortableChange) {
        syncEngine.scheduleAutoPush();
      }
    }
  });

  browser.webRequest?.onBeforeRequest?.addListener(
    (details) => {
      trackerMonitor.handleBeforeRequest(details);
      threatMonitor.handleBeforeRequest(details);
      piiMonitor.handleBeforeRequest(details);
      return undefined;
    },
    { urls: ['<all_urls>'] },
  );

  runSafely('trackerMonitor init', () => trackerMonitor.refreshConfig());
  runSafely('threatMonitor init', () => threatMonitor.refreshConfig());
  runSafely('piiMonitor init', () => piiMonitor.refreshConfig());

  browser.runtime.onInstalled.addListener(() => {
    runSafely('onInstalled bootstrap', bootstrap);
  });

  browser.runtime.onStartup.addListener(() => {
    runSafely('onStartup bootstrap', bootstrap);
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    const now = new Date();
    if (alarm.name === ALARM_TIME_TRACKER) {
      runSafely('timeTracker tick', () => timeTracker.handleTickAlarm(now));
    } else if (alarm.name === ALARM_SCHEDULE_BOUNDARY) {
      runSafely('schedule boundary', () => scheduler.evaluateSchedules(now));
    } else if (alarm.name === ALARM_SITE_UNLOCK_EXPIRY) {
      runSafely('site unlock expiry', async () => {
        await blocklistEngine.handleExpiryAlarm(now);
        const effectiveState = await storageStore.getEffectiveState({ now });
        await broadcastEvent('STATE_UPDATED', { effectiveState });
      });
    } else if (alarm.name === ALARM_POMODORO_PHASE_END) {
      runSafely('pomodoro phase end', () => pomodoro.handlePhaseEndAlarm(now));
    } else if (alarm.name === ALARM_POMODORO_BADGE_TICK) {
      runSafely('pomodoro badge tick', () =>
        pomodoro.handleBadgeTickAlarm(now),
      );
    } else if (alarm.name === ALARM_MIDNIGHT_MAINTENANCE) {
      runSafely('midnight maintenance', async () => {
        try {
          await analytics.runMidnightMaintenance(now);
        } catch (err) {
          console.error('[FocusLayer] analytics midnight maintenance failed', err);
        }
        try {
          await timeTracker.resetMidnight(now);
        } catch (err) {
          console.error('[FocusLayer] timeTracker midnight reset failed', err);
        }
        try {
          await pomodoro.resetMidnight(now);
        } catch (err) {
          console.error('[FocusLayer] pomodoro midnight reset failed', err);
        }
        try {
          await scheduler.evaluateSchedules(now);
        } catch (err) {
          console.error('[FocusLayer] scheduler midnight evaluation failed', err);
        }
        try {
          const effectiveState = await storageStore.getEffectiveState({ now });
          await broadcastEvent('STATE_UPDATED', { effectiveState });
        } catch (err) {
          console.error('[FocusLayer] midnight STATE_UPDATED broadcast failed', err);
        }
      });
    }
  });

  browser.tabs.onActivated.addListener(({ tabId, windowId }) => {
    runSafely('tabs.onActivated', () =>
      timeTracker.handleTabActivated(tabId, windowId),
    );
  });

  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.title) {
      threatMonitor.handleTabTitleUpdated(tabId, changeInfo.title, tab?.url);
    }
    runSafely('blocklist.onUpdated', () =>
      blocklistEngine.handleTabUpdated(tabId, changeInfo, tab),
    );
    runSafely('tabs.onUpdated', () =>
      timeTracker.handleTabUpdated(tabId, changeInfo, tab),
    );
  });

  browser.tabs.onCreated?.addListener((tab) => {
    runSafely('blocklist.onTabCreated', () =>
      blocklistEngine.handleTabCreated(tab),
    );
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    trackerMonitor.handleTabRemoved(tabId);
    threatMonitor.handleTabRemoved(tabId);
    runSafely('tabs.onRemoved', () => timeTracker.handleTabRemoved(tabId));
  });

  browser.windows.onCreated?.addListener((win) => {
    if (!win.incognito) return;
    runSafely('blocklist.onWindowCreated', () =>
      blocklistEngine.handleIncognitoWindowCreated(win),
    );
  });

  browser.windows.onFocusChanged.addListener((windowId) => {
    runSafely('windows.onFocusChanged', () =>
      timeTracker.handleWindowFocusChanged(windowId),
    );
  });
});
