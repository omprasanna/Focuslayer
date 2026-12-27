import {
  createDefaultPiiMonitorConfig,
  getLocalDateKey,
} from '../storage/defaults.ts';
import type { StorageStore } from '../storage/store.ts';
import type { PiiMonitorConfig } from '../types/index.ts';
import { extractRegistrableHost } from '../utils/domainMatcher.ts';
import {
  computePiiLeakFingerprint,
  detectPiiInUrl,
} from '../utils/piiSecurity.ts';

export interface PiiRequestDetails {
  tabId: number;
  url: string;
  type: string;
}

export interface PiiMonitorOptions {
  store: StorageStore;
  now?: () => Date;
}

const DEDUP_WINDOW_MS = 10_000;

function isTrustedDomain(domain: string, trustedDomains: readonly string[]): boolean {
  const bare = domain.trim().toLowerCase();
  return trustedDomains.some(
    (entry) => bare === entry || bare.endsWith(`.${entry}`),
  );
}

/**
 * Background URL PII monitor that inspects outbound `http(s)` requests for
 * sensitive credentials, tokens, emails, cards, SSNs, or API keys in query/hash
 * parameters and records ONLY redacted metadata in `fl:pii_leak_log`.
 */
export function createPiiMonitor(options: PiiMonitorOptions) {
  const { store } = options;
  const now = options.now ?? (() => new Date());

  let config: PiiMonitorConfig = createDefaultPiiMonitorConfig();
  let configLoaded = false;
  let configRefreshPromise: Promise<void> | null = null;
  let isPaused = false;
  const recentDedup = new Map<string, number>();

  function pruneDedup(nowMs: number): void {
    if (recentDedup.size < 200) return;
    for (const [key, ts] of recentDedup.entries()) {
      if (nowMs - ts > DEDUP_WINDOW_MS) {
        recentDedup.delete(key);
      }
    }
  }

  function isDuplicate(key: string, nowMs: number): boolean {
    pruneDedup(nowMs);
    const last = recentDedup.get(key);
    if (last !== undefined && nowMs - last < DEDUP_WINDOW_MS) {
      return true;
    }
    recentDedup.set(key, nowMs);
    return false;
  }

  async function refreshConfig(): Promise<void> {
    const settings = await store.getSettings();
    config = settings.piiMonitor ?? createDefaultPiiMonitorConfig();
    isPaused = settings.isPaused === true;
    configLoaded = true;
  }

  async function hydrateAndHandle(details: PiiRequestDetails): Promise<void> {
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

  async function persistDetections(
    domain: string,
    detections: ReturnType<typeof detectPiiInUrl>,
    currentNow: Date,
  ): Promise<void> {
    const dateKey = getLocalDateKey(currentNow);
    const timestamp = currentNow.toISOString();
    for (const det of detections) {
      const fingerprint = computePiiLeakFingerprint(
        domain,
        det.type,
        'url',
        det.redactedPreview,
      );
      try {
        await store.recordPiiLeak(
          {
            id: crypto.randomUUID(),
            fingerprint,
            timestamp,
            dateKey,
            domain,
            leakType: det.type,
            severity: det.severity,
            source: 'url',
            label: det.label,
            redactedPreview: det.redactedPreview,
          },
          currentNow,
        );
      } catch {
        // Ignore transient storage errors in background listener.
      }
    }
  }

  function handleBeforeRequest(details: PiiRequestDetails): void {
    if (!/^https?:\/\//i.test(details.url)) return;
    if (details.type !== 'main_frame' && details.type !== 'xmlhttprequest') {
      return;
    }

    if (!configLoaded) {
      void hydrateAndHandle(details).catch(() => {
        // Ignore hydration errors in restricted environments.
      });
      return;
    }

    if (!config.enabled || !config.scanUrls || isPaused) return;

    const domain = extractRegistrableHost(details.url);
    if (!domain || isTrustedDomain(domain, config.trustedDomains)) return;

    const detections = detectPiiInUrl(details.url);
    if (detections.length === 0) return;

    const currentNow = now();
    const nowMs = currentNow.getTime();
    const fresh = detections.filter((det) => {
      const key = `${domain}:${det.type}:${det.redactedPreview}`;
      return !isDuplicate(key, nowMs);
    });
    if (fresh.length === 0) return;

    void persistDetections(domain, fresh, currentNow).catch(() => {
      // Non-fatal persistence error.
    });
  }

  function clearLiveState(): void {
    recentDedup.clear();
  }

  return {
    refreshConfig,
    handleBeforeRequest,
    clearLiveState,
  };
}

export type PiiMonitor = ReturnType<typeof createPiiMonitor>;
