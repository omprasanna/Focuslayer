import { browser, type Browser } from 'wxt/browser';
import type { StorageStore } from '../storage/store.ts';
import type { CustomBlockEntry, DomainExceptionEntry } from '../types/index.ts';
import {
  evaluateCustomBlockForUrl,
  validateExternalRedirectUrl,
} from '../utils/domainMatcher.ts';
import { createSerialQueue } from '../utils/serialQueue.ts';

export const DNR_CUSTOM_BLOCK_ID_START = 10_000 as const;
export const DNR_CUSTOM_BLOCK_ID_END = 14_999 as const;
export const DNR_DOMAIN_EXCEPTION_ID_START = 20_000 as const;
export const DNR_DOMAIN_EXCEPTION_ID_END = 24_999 as const;
export const DNR_MAX_RULES_PER_BAND = 5_000 as const;
export const DNR_MAX_TOTAL_RULES = 5_000 as const;
export const DNR_MAX_REGEX_RULES = 1_000 as const;

export const DNR_PRIORITY_CUSTOM_BLOCK = 10 as const;
export const DNR_PRIORITY_DOMAIN_EXCEPTION = 100 as const;

export function computeDnrBlockPriority(entry: CustomBlockEntry): number {
  if (!entry.pathPrefix) {
    return entry.matchSubdomains ? DNR_PRIORITY_CUSTOM_BLOCK : 20;
  }
  return (
    30 +
    Math.min(entry.pathPrefix.length, 50) +
    (entry.matchSubdomains ? 0 : 10)
  );
}

type DnrRule = Browser.declarativeNetRequest.Rule;
type DnrRuleCondition = Browser.declarativeNetRequest.RuleCondition;

export interface DnrApiLike {
  getDynamicRules(): Promise<DnrRule[]>;
  updateDynamicRules(options: {
    removeRuleIds?: number[];
    addRules?: DnrRule[];
  }): Promise<void>;
}

export interface TabsApiLike {
  query(queryInfo: Browser.tabs.QueryInfo): Promise<Browser.tabs.Tab[]>;
  update(
    tabId: number,
    updateProperties: Browser.tabs.UpdateProperties,
  ): Promise<Browser.tabs.Tab | undefined>;
}

export interface BlocklistEngineOptions {
  store: StorageStore;
  dnrApi?: DnrApiLike | null;
  tabsApi?: TabsApiLike | null;
  getExtensionUrl?: (path: string) => string;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isManagedRuleId(id: number): boolean {
  return (
    (id >= DNR_CUSTOM_BLOCK_ID_START && id <= DNR_CUSTOM_BLOCK_ID_END) ||
    (id >= DNR_DOMAIN_EXCEPTION_ID_START && id <= DNR_DOMAIN_EXCEPTION_ID_END)
  );
}

/**
 * Builds the relative extension path to the dedicated FocusLayer Blocked Page.
 */
export function buildBlockedPageUrl(
  entry: Pick<CustomBlockEntry, 'id' | 'domain' | 'label' | 'pathPrefix'>,
  reason: 'blocklist' = 'blocklist',
): string {
  const params = new URLSearchParams();
  params.set('domain', entry.domain);
  params.set('reason', reason);
  params.set('ruleId', entry.id);
  if (entry.pathPrefix) {
    params.set('path', entry.pathPrefix);
  }
  if (entry.label?.trim()) {
    params.set('label', entry.label.trim());
  }
  return `/blocked.html?${params.toString()}`;
}

function buildRuleCondition(rule: {
  domain: string;
  matchSubdomains: boolean;
  pathPrefix?: string;
}): DnrRuleCondition {
  const domain = rule.domain.trim().toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
  const resourceTypes: DnrRuleCondition['resourceTypes'] = ['main_frame'];

  if (rule.matchSubdomains && !rule.pathPrefix) {
    return {
      urlFilter: `||${domain}^`,
      resourceTypes,
      isUrlFilterCaseSensitive: false,
    };
  }

  const escapedDomain = escapeRegex(domain);
  const hostPattern = rule.matchSubdomains
    ? `([a-z0-9-]+\\.)*${escapedDomain}`
    : `(www\\.)?${escapedDomain}`;
  const pathPattern = rule.pathPrefix
    ? escapeRegex(rule.pathPrefix.replace(/\/+$/, '').toLowerCase())
    : '';

  return {
    regexFilter: `^https?://${hostPattern}(:[0-9]+)?${pathPattern}(/|\\?|#|$)`,
    resourceTypes,
    isUrlFilterCaseSensitive: false,
  };
}

function resolveSafeRedirectUrl(
  entry: CustomBlockEntry,
  blocklist: readonly CustomBlockEntry[],
  exceptions: readonly DomainExceptionEntry[],
): string | null {
  if (!entry.redirectUrl) return null;
  const validated = validateExternalRedirectUrl(entry.redirectUrl);
  if (!validated.ok) return null;

  const evalResult = evaluateCustomBlockForUrl(
    validated.url,
    blocklist,
    exceptions,
    false,
  );
  return evalResult.blocked ? null : validated.url;
}

/**
 * Compiles enabled custom blocklist entries and domain exceptions into MV3
 * `declarativeNetRequest` dynamic rules with loop protection.
 */
export function buildDnrRules(
  blocklist: readonly CustomBlockEntry[],
  exceptions: readonly DomainExceptionEntry[],
  isPaused: boolean = false,
): DnrRule[] {
  if (isPaused) return [];

  const rules: DnrRule[] = [];
  let regexCount = 0;

  const enabledExceptions = exceptions.filter((entry) => entry.enabled);
  let exceptionIndex = 0;
  for (const entry of enabledExceptions) {
    if (rules.length >= DNR_MAX_TOTAL_RULES || exceptionIndex >= DNR_MAX_RULES_PER_BAND) {
      break;
    }
    const condition = buildRuleCondition(entry);
    const isRegex = condition.regexFilter !== undefined;
    if (isRegex && regexCount >= DNR_MAX_REGEX_RULES) continue;
    if (isRegex) regexCount += 1;
    rules.push({
      id: DNR_DOMAIN_EXCEPTION_ID_START + exceptionIndex,
      priority: DNR_PRIORITY_DOMAIN_EXCEPTION,
      action: { type: 'allow' },
      condition,
    });
    exceptionIndex += 1;
  }

  const enabledBlocks = blocklist.filter((entry) => entry.enabled);
  let blockIndex = 0;
  for (const entry of enabledBlocks) {
    if (rules.length >= DNR_MAX_TOTAL_RULES || blockIndex >= DNR_MAX_RULES_PER_BAND) {
      break;
    }
    const condition = buildRuleCondition(entry);
    const isRegex = condition.regexFilter !== undefined;
    if (isRegex && regexCount >= DNR_MAX_REGEX_RULES) continue;
    if (isRegex) regexCount += 1;
    const safeExternalUrl = resolveSafeRedirectUrl(entry, blocklist, exceptions);
    rules.push({
      id: DNR_CUSTOM_BLOCK_ID_START + blockIndex,
      priority: computeDnrBlockPriority(entry),
      action: {
        type: 'redirect',
        redirect: safeExternalUrl
          ? { url: safeExternalUrl }
          : { extensionPath: buildBlockedPageUrl(entry) },
      },
      condition,
    });
    blockIndex += 1;
  }

  return rules;
}

function defaultGetExtensionUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  try {
    if (normalized.startsWith('/blocked.html')) {
      return `${browser.runtime.getURL('/blocked.html')}${normalized.slice('/blocked.html'.length)}`;
    }
    return `${browser.runtime.getURL('/options.html').replace(/\/options\.html$/, '')}${normalized}`;
  } catch {
    return normalized;
  }
}

function resolveDefaultDnrApi(): DnrApiLike | null {
  try {
    const api = browser.declarativeNetRequest;
    if (
      api &&
      typeof api.getDynamicRules === 'function' &&
      typeof api.updateDynamicRules === 'function'
    ) {
      return api;
    }
  } catch {
    // Ignore when declarativeNetRequest is unavailable (e.g. unit test mocks).
  }
  return null;
}

function resolveDefaultTabsApi(): TabsApiLike | null {
  try {
    const api = browser.tabs;
    if (
      api &&
      typeof api.query === 'function' &&
      typeof api.update === 'function'
    ) {
      return api;
    }
  } catch {
    // Ignore when tabs API is unavailable.
  }
  return null;
}

/**
 * Coordinates MV3 `declarativeNetRequest` dynamic rules and open-tab redirect
 * enforcement for Custom Blocklist, Domain Exceptions, and External Redirects.
 */
export function createBlocklistEngine(options: BlocklistEngineOptions) {
  const { store } = options;
  const dnrApi =
    options.dnrApi === undefined ? resolveDefaultDnrApi() : options.dnrApi;
  const tabsApi =
    options.tabsApi === undefined ? resolveDefaultTabsApi() : options.tabsApi;
  const getExtensionUrl = options.getExtensionUrl ?? defaultGetExtensionUrl;

  const enqueueSync = createSerialQueue();

  function resolveDestinationUrl(
    entry: CustomBlockEntry,
    effectiveRedirectUrl: string | null,
  ): string {
    if (effectiveRedirectUrl) return effectiveRedirectUrl;
    return getExtensionUrl(buildBlockedPageUrl(entry));
  }

  async function enforceOpenTabs(
    blocklist: readonly CustomBlockEntry[],
    exceptions: readonly DomainExceptionEntry[],
    isPaused: boolean,
  ): Promise<number> {
    if (isPaused || !tabsApi) return 0;

    let tabs: Browser.tabs.Tab[] = [];
    try {
      tabs = await tabsApi.query({});
    } catch {
      return 0;
    }

    let redirected = 0;
    for (const tab of tabs) {
      if (typeof tab.id !== 'number' || !tab.url) continue;
      const evaluation = evaluateCustomBlockForUrl(
        tab.url,
        blocklist,
        exceptions,
        false,
      );
      if (!evaluation.blocked) continue;

      const destination = resolveDestinationUrl(
        evaluation.entry,
        evaluation.effectiveRedirectUrl,
      );
      if (destination === tab.url) continue;

      try {
        await tabsApi.update(tab.id, { url: destination });
        redirected += 1;
      } catch {
        // Tab may have closed between query and update.
      }
    }

    return redirected;
  }

  async function runSync(): Promise<void> {
    const [settings, blocklist, exceptions] = await Promise.all([
      store.getSettings(),
      store.getBlocklist(),
      store.getDomainExceptions(),
    ]);
    const isPaused = settings.isPaused === true;
    const nextRules = buildDnrRules(blocklist, exceptions, isPaused);

    if (dnrApi) {
      try {
        const existingRules = await dnrApi.getDynamicRules();
        const removeRuleIds = existingRules
          .map((rule) => rule.id)
          .filter(isManagedRuleId);
        await dnrApi.updateDynamicRules({
          removeRuleIds,
          addRules: nextRules,
        });
      } catch (err) {
        console.error('[FocusLayer] Failed to sync declarativeNetRequest rules:', err);
      }
    }

    await enforceOpenTabs(blocklist, exceptions, isPaused);
  }

  const syncRules = enqueueSync(runSync);

  async function handleTabUpdated(
    tabId: number,
    changeInfo: { url?: string; status?: string },
    tab?: Browser.tabs.Tab,
  ): Promise<boolean> {
    const targetUrl =
      changeInfo.url ?? (changeInfo.status === 'loading' ? tab?.url : undefined);
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl) || !tabsApi) {
      return false;
    }

    const [settings, blocklist, exceptions] = await Promise.all([
      store.getSettings(),
      store.getBlocklist(),
      store.getDomainExceptions(),
    ]);

    const evaluation = evaluateCustomBlockForUrl(
      targetUrl,
      blocklist,
      exceptions,
      settings.isPaused === true,
    );
    if (!evaluation.blocked) return false;

    const destination = resolveDestinationUrl(
      evaluation.entry,
      evaluation.effectiveRedirectUrl,
    );
    if (destination === targetUrl) return false;

    try {
      await tabsApi.update(tabId, { url: destination });
      return true;
    } catch {
      return false;
    }
  }

  return {
    syncRules,
    enforceOpenTabs,
    handleTabUpdated,
  };
}

export type BlocklistEngine = ReturnType<typeof createBlocklistEngine>;
