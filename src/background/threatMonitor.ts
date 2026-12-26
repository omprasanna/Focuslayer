import {
  createDefaultThreatProtectionConfig,
  getLocalDateKey,
} from '../storage/defaults.ts';
import type { StorageStore } from '../storage/store.ts';
import type {
  DomainExceptionEntry,
  TabThreatSnapshot,
  ThreatEvent,
  ThreatProtectionConfig,
} from '../types/index.ts';
import {
  extractRegistrableHost,
  matchesDomainRule,
} from '../utils/domainMatcher.ts';
import {
  analyzeUrlThreat,
  detectBrowserThreatInterstitial,
  lookupThreatDomain,
  sanitizeThreatUrl,
  type ThreatCategory,
  type ThreatRuleId,
  type ThreatSeverity,
} from '../utils/threatCatalog.ts';

export interface ThreatRequestDetails {
  tabId: number;
  url: string;
  type: string;
  initiator?: string;
  documentUrl?: string;
}

export interface ThreatMonitorOptions {
  store: StorageStore;
  now?: () => Date;
  flushDelayMs?: number;
}

export interface NavigationThreatBlockInput {
  tabId: number;
  url: string;
  domain: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  rule: ThreatRuleId;
  label: string;
}

interface LiveTabThreatState {
  siteDomain: string;
  blockedCount: number;
  detectedCount: number;
  recentThreats: ThreatEvent[];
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
]);

const DEDUP_WINDOW_MS = 3_000;
const MAX_RECENT_PER_TAB = 20;

function isCategoryEnabled(
  category: ThreatCategory,
  config: ThreatProtectionConfig,
): boolean {
  switch (category) {
    case 'phishing':
      return config.blockPhishing;
    case 'malware':
      return config.blockMalware;
    case 'cryptominer':
      return config.blockCryptominers;
    case 'scam':
      return config.blockScams;
  }
}

/**
 * Real-time local-first MV3 threat monitor that observes main-frame and
 * subresource requests, deduplicates repeated events, maintains per-tab threat
 * snapshots for the Popup, and flushes batched events to `fl:threat_log`.
 */
export function createThreatMonitor(options: ThreatMonitorOptions) {
  const { store } = options;
  const now = options.now ?? (() => new Date());
  const flushDelayMs = options.flushDelayMs ?? 1500;

  let config: ThreatProtectionConfig = createDefaultThreatProtectionConfig();
  let configLoaded = false;
  let configRefreshPromise: Promise<void> | null = null;
  let isPaused = false;
  let exceptions: DomainExceptionEntry[] = [];

  const tabs = new Map<number, LiveTabThreatState>();
  const recentDedup = new Map<string, number>();
  let pending: ThreatEvent[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  function pruneDedup(nowMs: number): void {
    if (recentDedup.size < 200) return;
    for (const [key, ts] of recentDedup.entries()) {
      if (nowMs - ts > DEDUP_WINDOW_MS) {
        recentDedup.delete(key);
      }
    }
  }

  function isDuplicate(
    tabId: number,
    domain: string,
    rule: string,
    source: 'navigation' | 'subresource',
    nowMs: number,
  ): boolean {
    pruneDedup(nowMs);
    const key =
      source === 'navigation'
        ? `${tabId}:${domain}:navigation`
        : `${tabId}:${domain}:${rule}:${source}`;
    const lastTs = recentDedup.get(key);
    if (lastTs !== undefined && nowMs - lastTs < DEDUP_WINDOW_MS) {
      return true;
    }
    recentDedup.set(key, nowMs);
    return false;
  }

  function isExempted(urlStr: string): boolean {
    if (!config.allowExceptions) return false;
    return exceptions.some(
      (entry) => entry.enabled && matchesDomainRule(urlStr, entry),
    );
  }

  function ensureTabState(tabId: number, siteDomain: string): LiveTabThreatState {
    let state = tabs.get(tabId);
    if (!state) {
      state = {
        siteDomain,
        blockedCount: 0,
        detectedCount: 0,
        recentThreats: [],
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
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    await store.recordThreatEventsBatch(batch, nowDate);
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

  function recordEvent(
    tabId: number,
    event: ThreatEvent,
    immediate: boolean = false,
  ): void {
    if (tabId >= 0) {
      const tabState = ensureTabState(tabId, event.siteDomain ?? event.domain);
      if (event.action === 'blocked') {
        tabState.blockedCount += 1;
      } else {
        tabState.detectedCount += 1;
      }
      tabState.recentThreats = [event, ...tabState.recentThreats].slice(
        0,
        MAX_RECENT_PER_TAB,
      );
    }
    pending.push(event);
    if (immediate) {
      void flush().catch(() => {
        // Ignore transient storage errors during immediate flush.
      });
    } else {
      scheduleFlush();
    }
  }

  async function refreshConfig(): Promise<void> {
    const [settings, domainExceptions] = await Promise.all([
      store.getSettings(),
      store.getDomainExceptions(),
    ]);
    config = settings.threatProtection ?? createDefaultThreatProtectionConfig();
    isPaused = settings.isPaused === true;
    exceptions = domainExceptions.filter((entry) => entry.enabled);
    configLoaded = true;
  }

  async function hydrateAndHandle(details: ThreatRequestDetails): Promise<void> {
    if (!configRefreshPromise) {
      configRefreshPromise = (async () => {
        try {
          await refreshConfig();
        } finally {
          configRefreshPromise = null;
        }
      })();
    }
    await configRefreshPromise;
    if (configLoaded) {
      handleBeforeRequest(details);
    }
  }

  function handleBeforeRequest(details: ThreatRequestDetails): void {
    // Ignore non-http(s) navigations (e.g. chrome-extension://blocked.html)
    // so redirecting a tab never wipes its live threat snapshot.
    if (!/^https?:\/\//i.test(details.url)) return;

    if (!configLoaded) {
      void hydrateAndHandle(details).catch(() => {
        // Ignore hydration errors in restricted environments.
      });
      return;
    }

    if (!config.enabled || isPaused || details.tabId < 0) return;

    const currentNow = now();
    const nowMs = currentNow.getTime();
    const dateKey = getLocalDateKey(currentNow);
    const timestamp = currentNow.toISOString();

    if (details.type === 'main_frame') {
      const siteHost = extractRegistrableHost(details.url) ?? '';
      if (isExempted(details.url)) {
        tabs.set(details.tabId, {
          siteDomain: siteHost,
          blockedCount: 0,
          detectedCount: 0,
          recentThreats: [],
        });
        return;
      }

      const match = analyzeUrlThreat(details.url, config);
      if (!match) {
        tabs.set(details.tabId, {
          siteDomain: siteHost,
          blockedCount: 0,
          detectedCount: 0,
          recentThreats: [],
        });
        return;
      }
      if (
        isDuplicate(details.tabId, match.domain, match.rule, 'navigation', nowMs)
      ) {
        return;
      }

      tabs.set(details.tabId, {
        siteDomain: siteHost,
        blockedCount: 0,
        detectedCount: 0,
        recentThreats: [],
      });
      recordEvent(
        details.tabId,
        {
          id: crypto.randomUUID(),
          timestamp,
          dateKey,
          domain: match.domain,
          sanitizedUrl: match.sanitizedUrl,
          ...(siteHost ? { siteDomain: siteHost } : {}),
          category: match.category,
          severity: match.severity,
          rule: match.rule,
          label: match.label,
          source: 'navigation',
          action: 'blocked',
        },
        true,
      );
      return;
    }

    if (!SUBRESOURCE_TYPES.has(details.type)) return;

    const host = extractRegistrableHost(details.url);
    if (!host) return;
    const hit = lookupThreatDomain(host);
    if (!hit || !isCategoryEnabled(hit.category, config)) return;
    if (isExempted(details.url)) return;

    if (
      isDuplicate(details.tabId, hit.domain, 'catalog_domain', 'subresource', nowMs)
    ) {
      return;
    }

    const existingTab = tabs.get(details.tabId);
    const pageHost =
      extractRegistrableHost(details.documentUrl ?? details.initiator) ??
      existingTab?.siteDomain ??
      undefined;

    recordEvent(details.tabId, {
      id: crypto.randomUUID(),
      timestamp,
      dateKey,
      domain: hit.domain,
      sanitizedUrl: sanitizeThreatUrl(details.url),
      ...(pageHost ? { siteDomain: pageHost } : {}),
      category: hit.category,
      severity: hit.severity,
      rule: 'catalog_domain',
      label: hit.label,
      source: 'subresource',
      action: hit.category === 'cryptominer' ? 'blocked' : 'detected',
    });
  }

  async function hydrateAndHandleInterstitial(
    tabId: number,
    title: string,
    url: string,
  ): Promise<void> {
    if (!configRefreshPromise) {
      configRefreshPromise = (async () => {
        try {
          await refreshConfig();
        } finally {
          configRefreshPromise = null;
        }
      })();
    }
    await configRefreshPromise;
    if (configLoaded) {
      handleTabTitleUpdated(tabId, title, url);
    }
  }

  function handleTabTitleUpdated(
    tabId: number,
    title: string | undefined,
    url: string | undefined,
  ): void {
    if (!title || !url || tabId < 0) return;
    const hit = detectBrowserThreatInterstitial(url, title);
    if (!hit) return;

    if (!configLoaded) {
      void hydrateAndHandleInterstitial(tabId, title, url).catch(() => {
        // Ignore hydration errors in restricted environments.
      });
      return;
    }

    if (!config.enabled || isPaused || !isCategoryEnabled(hit.category, config)) {
      return;
    }
    if (isExempted(url)) {
      return;
    }

    const currentNow = now();
    const nowMs = currentNow.getTime();
    if (
      isDuplicate(tabId, hit.domain, 'browser_interstitial', 'navigation', nowMs)
    ) {
      return;
    }

    recordEvent(
      tabId,
      {
        id: crypto.randomUUID(),
        timestamp: currentNow.toISOString(),
        dateKey: getLocalDateKey(currentNow),
        domain: hit.domain,
        sanitizedUrl: hit.sanitizedUrl,
        siteDomain: hit.domain,
        category: hit.category,
        severity: hit.severity,
        rule: 'browser_interstitial',
        label: hit.label,
        source: 'navigation',
        action: 'blocked',
      },
      true,
    );
  }

  function recordNavigationThreatBlock(
    input: NavigationThreatBlockInput,
  ): void {
    const currentNow = now();
    const nowMs = currentNow.getTime();
    if (
      isDuplicate(
        input.tabId,
        input.domain,
        input.rule,
        'navigation',
        nowMs,
      )
    ) {
      return;
    }
    const siteHost = extractRegistrableHost(input.url) ?? input.domain;
    recordEvent(
      input.tabId,
      {
        id: crypto.randomUUID(),
        timestamp: currentNow.toISOString(),
        dateKey: getLocalDateKey(currentNow),
        domain: input.domain,
        sanitizedUrl: sanitizeThreatUrl(input.url),
        siteDomain: siteHost,
        category: input.category,
        severity: input.severity,
        rule: input.rule,
        label: input.label,
        source: 'navigation',
        action: 'blocked',
      },
      true,
    );
  }

  function handleTabRemoved(tabId: number): void {
    tabs.delete(tabId);
  }

  function getTabSnapshot(tabId: number): TabThreatSnapshot | null {
    const state = tabs.get(tabId);
    if (!state) return null;
    return {
      tabId,
      siteDomain: state.siteDomain,
      blockedCount: state.blockedCount,
      detectedCount: state.detectedCount,
      recentThreats: [...state.recentThreats],
    };
  }

  function clearLiveState(): void {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    pending = [];
    tabs.clear();
    recentDedup.clear();
  }

  return {
    refreshConfig,
    handleBeforeRequest,
    handleTabTitleUpdated,
    recordNavigationThreatBlock,
    handleTabRemoved,
    getTabSnapshot,
    flush,
    clearLiveState,
  };
}

export type ThreatMonitor = ReturnType<typeof createThreatMonitor>;
