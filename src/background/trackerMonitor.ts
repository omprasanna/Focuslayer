import { createDefaultTrackingMonitorConfig } from '../storage/defaults.ts';
import type { StorageStore } from '../storage/store.ts';
import type {
  TabTrackerSnapshot,
  TrackerCategory,
  TrackerCategoryCounts,
  TrackingMonitorConfig,
} from '../types/index.ts';
import { extractRegistrableHost } from '../utils/domainMatcher.ts';
import {
  classifyTrackerRequest,
  detectTrackingParams,
} from '../utils/trackerCatalog.ts';

export interface TrackerRequestDetails {
  tabId: number;
  url: string;
  type: string;
  initiator?: string;
  documentUrl?: string;
}

export interface TrackerMonitorOptions {
  store: StorageStore;
  now?: () => Date;
  flushDelayMs?: number;
}

interface LiveTrackerEntry {
  domain: string;
  owner: string;
  category: TrackerCategory;
  count: number;
  blocked: boolean;
}

interface LiveTabState {
  siteDomain: string;
  totalRequests: number;
  blockedRequests: number;
  trackingParamsFound: Set<string>;
  trackers: Map<string, LiveTrackerEntry>;
}

interface PendingSiteDelta {
  siteDomain: string;
  totalDetections: number;
  blockedDetections: number;
  trackingParamsDetected: number;
  byCategory: TrackerCategoryCounts;
  trackerDomains: Set<string>;
}

const SUBRESOURCE_TYPES = new Set([
  'script',
  'xmlhttprequest',
  'image',
  'ping',
  'sub_frame',
  'other',
  'stylesheet',
  'font',
  'media',
  'websocket',
  'object',
  'csp_report',
]);

function createEmptyCategoryCounts(): TrackerCategoryCounts {
  return {
    advertising: 0,
    analytics: 0,
    social: 0,
    session_replay: 0,
    fingerprinting: 0,
  };
}

/**
 * Real-time MV3 `webRequest` observer that classifies third-party trackers and
 * URL tracking query parameters locally, maintains per-tab snapshots for the
 * Popup, and flushes batched daily rollups to `fl:tracker_log`.
 */
export function createTrackerMonitor(options: TrackerMonitorOptions) {
  const { store } = options;
  const now = options.now ?? (() => new Date());
  const flushDelayMs = options.flushDelayMs ?? 3000;

  let config: TrackingMonitorConfig = createDefaultTrackingMonitorConfig();
  let configLoaded = false;
  let configRefreshPromise: Promise<void> | null = null;
  let isPaused = false;
  const tabs = new Map<number, LiveTabState>();
  const pending = new Map<string, PendingSiteDelta>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  function ensurePending(siteDomain: string): PendingSiteDelta {
    const key = siteDomain.toLowerCase();
    let delta = pending.get(key);
    if (!delta) {
      delta = {
        siteDomain: key,
        totalDetections: 0,
        blockedDetections: 0,
        trackingParamsDetected: 0,
        byCategory: createEmptyCategoryCounts(),
        trackerDomains: new Set<string>(),
      };
      pending.set(key, delta);
    }
    return delta;
  }

  function ensureTabState(tabId: number, siteDomain: string): LiveTabState {
    let state = tabs.get(tabId);
    if (!state) {
      state = {
        siteDomain,
        totalRequests: 0,
        blockedRequests: 0,
        trackingParamsFound: new Set<string>(),
        trackers: new Map<string, LiveTrackerEntry>(),
      };
      tabs.set(tabId, state);
    } else if (!state.siteDomain && siteDomain) {
      state.siteDomain = siteDomain;
    }
    return state;
  }

  async function flush(nowDate: Date = now()): Promise<void> {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (pending.size === 0) return;

    const batch = [...pending.values()].map((delta) => ({
      siteDomain: delta.siteDomain,
      totalDetections: delta.totalDetections,
      blockedDetections: delta.blockedDetections,
      trackingParamsDetected: delta.trackingParamsDetected,
      byCategory: { ...delta.byCategory },
      trackerDomains: [...delta.trackerDomains],
    }));
    pending.clear();
    await store.recordTrackerEventsBatch(batch, nowDate);
  }

  function scheduleFlush(): void {
    if (flushTimer !== null) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush().catch(() => {
        // Ignore transient storage errors during background flush.
      });
    }, flushDelayMs);
  }

  async function refreshConfig(): Promise<void> {
    const settings = await store.getSettings();
    config = settings.trackingMonitor ?? createDefaultTrackingMonitorConfig();
    isPaused = settings.isPaused === true;
    configLoaded = true;
  }

  function handleBeforeRequest(details: TrackerRequestDetails): void {
    if (!configLoaded) {
      if (!configRefreshPromise) {
        configRefreshPromise = refreshConfig().finally(() => {
          configRefreshPromise = null;
        });
      }
      void configRefreshPromise
        .then(() => {
          if (configLoaded) {
            handleBeforeRequest(details);
          }
        })
        .catch(() => {
          // Ignore hydration errors in restricted environments.
        });
      return;
    }

    if (!config.enabled || details.tabId < 0) return;

    if (details.type === 'main_frame') {
      const siteHost = extractRegistrableHost(details.url);
      const nextState: LiveTabState = {
        siteDomain: siteHost ?? '',
        totalRequests: 0,
        blockedRequests: 0,
        trackingParamsFound: new Set<string>(),
        trackers: new Map<string, LiveTrackerEntry>(),
      };
      tabs.set(details.tabId, nextState);

      if (siteHost) {
        const params = detectTrackingParams(details.url);
        if (params.length > 0) {
          for (const p of params) {
            nextState.trackingParamsFound.add(p);
          }
          const delta = ensurePending(siteHost);
          delta.trackingParamsDetected += params.length;
          scheduleFlush();
        }
      }
      return;
    }

    if (!SUBRESOURCE_TYPES.has(details.type)) return;

    const existingTab = tabs.get(details.tabId);
    const pageUrl =
      details.documentUrl ??
      details.initiator ??
      (existingTab?.siteDomain
        ? `https://${existingTab.siteDomain}/`
        : undefined);

    const classified = classifyTrackerRequest(details.url, pageUrl);
    if (!classified) return;

    const siteDomain = classified.pageHost ?? existingTab?.siteDomain ?? '';
    if (!siteDomain) return;

    const blocked = config.blockDetectedTrackers && !isPaused;
    const tabState = ensureTabState(details.tabId, siteDomain);
    tabState.totalRequests += 1;
    if (blocked) tabState.blockedRequests += 1;

    const existingTracker = tabState.trackers.get(classified.tracker.domain);
    if (existingTracker) {
      existingTracker.count += 1;
      if (blocked) existingTracker.blocked = true;
    } else {
      tabState.trackers.set(classified.tracker.domain, {
        domain: classified.tracker.domain,
        owner: classified.tracker.owner,
        category: classified.tracker.category,
        count: 1,
        blocked,
      });
    }

    const delta = ensurePending(siteDomain);
    delta.totalDetections += 1;
    if (blocked) delta.blockedDetections += 1;
    delta.byCategory[classified.tracker.category] += 1;
    if (delta.trackerDomains.size < 50) {
      delta.trackerDomains.add(classified.tracker.domain);
    }
    scheduleFlush();
  }

  function handleTabRemoved(tabId: number): void {
    tabs.delete(tabId);
  }

  function getTabSnapshot(tabId: number): TabTrackerSnapshot | null {
    const state = tabs.get(tabId);
    if (!state) return null;
    return {
      tabId,
      siteDomain: state.siteDomain,
      totalRequests: state.totalRequests,
      blockedRequests: state.blockedRequests,
      trackingParamsFound: [...state.trackingParamsFound].sort(),
      trackers: [...state.trackers.values()].sort((a, b) => b.count - a.count),
    };
  }

  function clearLiveState(): void {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    pending.clear();
    tabs.clear();
  }

  return {
    refreshConfig,
    handleBeforeRequest,
    handleTabRemoved,
    getTabSnapshot,
    flush,
    clearLiveState,
  };
}

export type TrackerMonitor = ReturnType<typeof createTrackerMonitor>;
