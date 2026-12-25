import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import {
  ALARM_MIDNIGHT_MAINTENANCE,
  ALARM_SCHEDULE_BOUNDARY,
  ALARM_SITE_UNLOCK_EXPIRY,
  ALARM_TIME_TRACKER,
  createAnalyticsEngine,
  createBlocklistEngine,
  createFocusScheduler,
  createTimeTracker,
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
  const blocklistEngine = createBlocklistEngine({ store: storageStore });
  const timeTracker = createTimeTracker({ store: storageStore });
  const scheduler = createFocusScheduler({
    store: storageStore,
    onSyncBlocklist: () => blocklistEngine.syncRules(),
  });

  async function bootstrap(): Promise<void> {
    const now = new Date();
    await storageStore.initializeStorage(now);
    const results = await Promise.allSettled([
      blocklistEngine.syncRules(),
      timeTracker.ensureAlarm(),
      timeTracker.syncFromBrowserState(now),
      scheduler.evaluateSchedules(now),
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
  });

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
    runSafely('blocklist.onUpdated', () =>
      blocklistEngine.handleTabUpdated(tabId, changeInfo, tab),
    );
    runSafely('tabs.onUpdated', () =>
      timeTracker.handleTabUpdated(tabId, changeInfo, tab),
    );
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    runSafely('tabs.onRemoved', () => timeTracker.handleTabRemoved(tabId));
  });

  browser.windows.onFocusChanged.addListener((windowId) => {
    runSafely('windows.onFocusChanged', () =>
      timeTracker.handleWindowFocusChanged(windowId),
    );
  });
});
