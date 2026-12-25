import { browser, type Browser } from 'wxt/browser';
import { z } from 'zod';
import type { StorageAreaLike, StorageStore } from '../storage/store.ts';
import {
  PomodoroRuntimeStateSchema,
  TempSiteUnlockSchema,
  type AdultContentConfig,
  type CustomBlockEntry,
  type DomainExceptionEntry,
  type GlobalSettings,
  type ScheduledDomainRule,
  type TempSiteUnlock,
  type TrackingMonitorConfig,
  type WhitelistOnlyModeConfig,
} from '../types/index.ts';
import {
  ADULT_BLOCK_DOMAINS,
  ADULT_KEYWORD_REGEX_FILTER,
  ADULT_TLD_REGEX_FILTER,
  SAFESEARCH_DNR_SPECS,
} from '../utils/adultContentFilter.ts';
import {
  TRACKER_DOMAINS,
  TRACKING_QUERY_PARAMS,
} from '../utils/trackerCatalog.ts';
import {
  evaluateCustomBlockForUrl,
  extractRegistrableHost,
  isLocalhostUrl,
  validateExternalRedirectUrl,
} from '../utils/domainMatcher.ts';
import { createSerialQueue } from '../utils/serialQueue.ts';
import {
  ALARM_SITE_UNLOCK_EXPIRY,
  BG_POMODORO_STATE_KEY,
  BG_SITE_UNLOCKS_KEY,
} from './constants.ts';
import { findActiveSchedule } from './scheduler.ts';

export const DNR_CUSTOM_BLOCK_ID_START = 10_000 as const;
export const DNR_CUSTOM_BLOCK_ID_END = 14_999 as const;
export const DNR_SCHEDULED_BLOCK_ID_START = 15_000 as const;
export const DNR_SCHEDULED_BLOCK_ID_END = 19_999 as const;
export const DNR_DOMAIN_EXCEPTION_ID_START = 20_000 as const;
export const DNR_DOMAIN_EXCEPTION_ID_END = 24_999 as const;
export const DNR_TEMP_UNLOCK_ID_START = 25_000 as const;
export const DNR_TEMP_UNLOCK_ID_END = 29_999 as const;
export const DNR_WHITELIST_ONLY_CATCHALL_ID = 30_000 as const;
export const DNR_WHITELIST_ONLY_ALLOW_START = 30_001 as const;
export const DNR_WHITELIST_ONLY_ALLOW_END = 30_010 as const;
export const DNR_ADULT_BLOCK_ID_START = 31_000 as const;
export const DNR_ADULT_BLOCK_ID_END = 34_999 as const;
export const DNR_ADULT_DOMAINS_RULE_ID = 31_000 as const;
export const DNR_ADULT_TLD_RULE_ID = 31_001 as const;
export const DNR_ADULT_KEYWORD_RULE_ID = 31_002 as const;
export const DNR_SAFESEARCH_ID_START = 31_100 as const;
export const DNR_TRACKER_BLOCK_ID_START = 35_000 as const;
export const DNR_TRACKER_BLOCK_ID_END = 35_999 as const;
export const DNR_TRACKER_DOMAINS_RULE_ID = 35_000 as const;
export const DNR_TRACKER_PARAMS_RULE_ID = 35_001 as const;
export const DNR_MAX_RULES_PER_BAND = 5_000 as const;
export const DNR_MAX_TOTAL_RULES = 5_000 as const;
export const DNR_MAX_REGEX_RULES = 1_000 as const;

export const DNR_PRIORITY_WHITELIST_ONLY = 1 as const;
export const DNR_PRIORITY_WHITELIST_ONLY_ALLOW = 5 as const;
export const DNR_PRIORITY_CUSTOM_BLOCK = 10 as const;
export const DNR_PRIORITY_SCHEDULED_BLOCK = 9 as const;
export const DNR_PRIORITY_TRACKER_BLOCK = 20 as const;
export const DNR_PRIORITY_ADULT_BLOCK = 25 as const;
export const DNR_PRIORITY_TRACKER_PARAMS = 6 as const;
export const DNR_PRIORITY_SAFESEARCH = 22 as const;
export const DNR_PRIORITY_DOMAIN_EXCEPTION = 100 as const;
export const DNR_PRIORITY_ADULT_STRICT = 120 as const;
export const DNR_PRIORITY_TEMP_UNLOCK = 150 as const;

export interface ActiveScheduledBlockContext {
  scheduleName?: string;
  blockedDomains?: readonly ScheduledDomainRule[];
  enableWhitelistOnly?: boolean;
}

export function computeDnrBlockPriority(
  entry: Pick<CustomBlockEntry, 'pathPrefix' | 'matchSubdomains'>,
  basePriority: number = DNR_PRIORITY_CUSTOM_BLOCK,
): number {
  const offset = basePriority - DNR_PRIORITY_CUSTOM_BLOCK;
  if (!entry.pathPrefix) {
    return (entry.matchSubdomains ? DNR_PRIORITY_CUSTOM_BLOCK : 20) + offset;
  }
  return (
    30 +
    Math.min(entry.pathPrefix.length, 50) +
    (entry.matchSubdomains ? 0 : 10) +
    offset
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

export interface AlarmsApiLike {
  create(name: string, alarmInfo: Browser.alarms.AlarmCreateInfo): Promise<void> | void;
  clear(name?: string): Promise<boolean> | boolean;
}

export interface BlocklistEngineOptions {
  store: StorageStore;
  storageArea?: StorageAreaLike;
  dnrApi?: DnrApiLike | null;
  tabsApi?: TabsApiLike | null;
  alarmsApi?: AlarmsApiLike | null;
  getExtensionUrl?: (path: string) => string;
  now?: () => Date;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isManagedRuleId(id: number): boolean {
  return (
    (id >= DNR_CUSTOM_BLOCK_ID_START && id <= DNR_CUSTOM_BLOCK_ID_END) ||
    (id >= DNR_SCHEDULED_BLOCK_ID_START && id <= DNR_SCHEDULED_BLOCK_ID_END) ||
    (id >= DNR_DOMAIN_EXCEPTION_ID_START && id <= DNR_DOMAIN_EXCEPTION_ID_END) ||
    (id >= DNR_TEMP_UNLOCK_ID_START && id <= DNR_TEMP_UNLOCK_ID_END) ||
    id === DNR_WHITELIST_ONLY_CATCHALL_ID ||
    (id >= DNR_WHITELIST_ONLY_ALLOW_START && id <= DNR_WHITELIST_ONLY_ALLOW_END) ||
    (id >= DNR_ADULT_BLOCK_ID_START && id <= DNR_ADULT_BLOCK_ID_END) ||
    (id >= DNR_TRACKER_BLOCK_ID_START && id <= DNR_TRACKER_BLOCK_ID_END)
  );
}

/**
 * Builds the relative extension path to the dedicated FocusLayer Blocked Page.
 */
export function buildBlockedPageUrl(
  entry:
    | Pick<CustomBlockEntry, 'id' | 'domain' | 'label' | 'pathPrefix'>
    | {
        id?: string;
        domain?: string;
        label?: string;
        pathPrefix?: string;
        scheduleName?: string;
      },
  reason:
    | 'blocklist'
    | 'scheduled_block'
    | 'whitelist_only'
    | 'adult_content' = 'blocklist',
): string {
  const params = new URLSearchParams();
  if (entry.domain) {
    params.set('domain', entry.domain);
  }
  params.set('reason', reason);
  if (entry.id) {
    params.set('ruleId', entry.id);
  }
  if (entry.pathPrefix) {
    params.set('path', entry.pathPrefix);
  }
  if (entry.label?.trim()) {
    params.set('label', entry.label.trim());
  }
  if ('scheduleName' in entry && entry.scheduleName?.trim()) {
    params.set('schedule', entry.scheduleName.trim());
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
  redirectUrl: string | null | undefined,
  blocklist: readonly CustomBlockEntry[],
  exceptions: readonly DomainExceptionEntry[],
  tempUnlocks?: readonly TempSiteUnlock[],
  nowMs?: number,
  whitelistOnlyMode?: WhitelistOnlyModeConfig,
  scheduledBlock?: ActiveScheduledBlockContext,
  adultContent?: AdultContentConfig,
): string | null {
  if (!redirectUrl) return null;
  const validated = validateExternalRedirectUrl(redirectUrl);
  if (!validated.ok) return null;

  const evalResult = evaluateCustomBlockForUrl(
    validated.url,
    blocklist,
    exceptions,
    false,
    tempUnlocks,
    nowMs,
    whitelistOnlyMode,
    scheduledBlock,
    adultContent,
  );
  return evalResult.blocked ? null : validated.url;
}

/**
 * Compiles enabled custom blocklist entries, domain exceptions, temporary site
 * unlocks, active scheduled browser-wide blocks, adult content rules, and
 * Whitelist-Only Mode rules into MV3 `declarativeNetRequest` dynamic rules
 * with loop protection.
 */
export function buildDnrRules(
  blocklist: readonly CustomBlockEntry[],
  exceptions: readonly DomainExceptionEntry[],
  isPaused: boolean = false,
  tempUnlocks: readonly TempSiteUnlock[] = [],
  nowMs: number = Date.now(),
  whitelistOnlyMode?: WhitelistOnlyModeConfig,
  scheduledBlock?: ActiveScheduledBlockContext,
  adultContent?: AdultContentConfig,
  trackingMonitor?: TrackingMonitorConfig,
): DnrRule[] {
  if (isPaused) return [];

  const rules: DnrRule[] = [];
  let regexCount = 0;

  const activeTempUnlocks = tempUnlocks.filter((u) => u.expiresAt > nowMs);
  let tempIndex = 0;
  for (const unlock of activeTempUnlocks) {
    if (rules.length >= DNR_MAX_TOTAL_RULES || tempIndex >= DNR_MAX_RULES_PER_BAND) {
      break;
    }
    const condition = buildRuleCondition({
      domain: unlock.domain,
      matchSubdomains: true,
      pathPrefix: unlock.pathPrefix,
    });
    const isRegex = condition.regexFilter !== undefined;
    if (isRegex && regexCount >= DNR_MAX_REGEX_RULES) continue;
    if (isRegex) regexCount += 1;
    rules.push({
      id: DNR_TEMP_UNLOCK_ID_START + tempIndex,
      priority: DNR_PRIORITY_TEMP_UNLOCK,
      action: { type: 'allow' },
      condition,
    });
    tempIndex += 1;
  }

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

  // Reserve and emit Whitelist-Only Mode rules before blocklist so the
  // catch-all is never starved by a large custom blocklist.
  const effectiveWhitelistOnly =
    whitelistOnlyMode?.enabled === true ||
    scheduledBlock?.enableWhitelistOnly === true;

  if (effectiveWhitelistOnly) {
    const allowLocalhost = whitelistOnlyMode?.allowLocalhost ?? true;
    const fromSchedule =
      whitelistOnlyMode?.enabled !== true &&
      scheduledBlock?.enableWhitelistOnly === true &&
      Boolean(scheduledBlock.scheduleName);

    let allowId = DNR_WHITELIST_ONLY_ALLOW_START;
    const pushAllow = (condition: DnrRuleCondition) => {
      if (allowId > DNR_WHITELIST_ONLY_ALLOW_END) return;
      if (rules.length >= DNR_MAX_TOTAL_RULES) return;
      const isRegex = condition.regexFilter !== undefined;
      if (isRegex && regexCount >= DNR_MAX_REGEX_RULES) return;
      if (isRegex) regexCount += 1;
      rules.push({
        id: allowId,
        priority: DNR_PRIORITY_WHITELIST_ONLY_ALLOW,
        action: { type: 'allow' },
        condition,
      });
      allowId += 1;
    };

    if (allowLocalhost) {
      pushAllow({
        urlFilter: '||localhost^',
        resourceTypes: ['main_frame'],
        isUrlFilterCaseSensitive: false,
      });
      pushAllow({
        urlFilter: '||127.0.0.1^',
        resourceTypes: ['main_frame'],
        isUrlFilterCaseSensitive: false,
      });
      pushAllow({
        regexFilter: '^https?://\\[::1\\](:[0-9]+)?(/|\\?|#|$)',
        resourceTypes: ['main_frame'],
        isUrlFilterCaseSensitive: false,
      });
    }

    let safeWlRedirectUrl: string | null = null;
    if (whitelistOnlyMode?.redirectUrl) {
      const validated = validateExternalRedirectUrl(whitelistOnlyMode.redirectUrl);
      if (validated.ok) {
        const evalTarget = evaluateCustomBlockForUrl(
          validated.url,
          blocklist,
          exceptions,
          false,
          [],
          nowMs,
          undefined,
          scheduledBlock?.blockedDomains?.length
            ? { blockedDomains: scheduledBlock.blockedDomains }
            : undefined,
          adultContent,
        );
        if (!evalTarget.blocked) {
          safeWlRedirectUrl = validated.url;
          const redirectHost = extractRegistrableHost(validated.url);
          if (
            redirectHost &&
            !(allowLocalhost && isLocalhostUrl(validated.url))
          ) {
            if (redirectHost === '[::1]' || redirectHost === '::1') {
              pushAllow({
                regexFilter: '^https?://\\[::1\\](:[0-9]+)?(/|\\?|#|$)',
                resourceTypes: ['main_frame'],
                isUrlFilterCaseSensitive: false,
              });
            } else {
              pushAllow(
                buildRuleCondition({
                  domain: redirectHost,
                  matchSubdomains: false,
                }),
              );
            }
          }
        }
      }
    }

    if (
      rules.length < DNR_MAX_TOTAL_RULES &&
      regexCount < DNR_MAX_REGEX_RULES
    ) {
      regexCount += 1;
      rules.push({
        id: DNR_WHITELIST_ONLY_CATCHALL_ID,
        priority: DNR_PRIORITY_WHITELIST_ONLY,
        action: {
          type: 'redirect',
          redirect: safeWlRedirectUrl
            ? { url: safeWlRedirectUrl }
            : {
                extensionPath: buildBlockedPageUrl(
                  fromSchedule && scheduledBlock?.scheduleName
                    ? { scheduleName: scheduledBlock.scheduleName }
                    : {},
                  'whitelist_only',
                ),
              },
        },
        condition: {
          regexFilter: '^https?://',
          resourceTypes: ['main_frame'],
          isUrlFilterCaseSensitive: false,
        },
      });
    }
  }

  // Reserve and emit Adult Content Blocking rules before large custom blocklists
  if (adultContent?.enabled) {
    const adultPriority = adultContent.allowExceptions
      ? DNR_PRIORITY_ADULT_BLOCK
      : DNR_PRIORITY_ADULT_STRICT;
    const safeAdultRedirect = resolveSafeRedirectUrl(
      adultContent.redirectUrl,
      blocklist,
      exceptions,
      tempUnlocks,
      nowMs,
      whitelistOnlyMode,
      scheduledBlock,
      adultContent,
    );
    const adultRedirectAction: DnrRule['action'] = {
      type: 'redirect',
      redirect: safeAdultRedirect
        ? { url: safeAdultRedirect }
        : { extensionPath: buildBlockedPageUrl({}, 'adult_content') },
    };

    if (
      adultContent.blockAdultDomains &&
      rules.length < DNR_MAX_TOTAL_RULES
    ) {
      rules.push({
        id: DNR_ADULT_DOMAINS_RULE_ID,
        priority: adultPriority,
        action: adultRedirectAction,
        condition: {
          requestDomains: [...ADULT_BLOCK_DOMAINS],
          resourceTypes: ['main_frame'],
        },
      });
    }

    if (
      adultContent.blockAdultTlds &&
      rules.length < DNR_MAX_TOTAL_RULES &&
      regexCount < DNR_MAX_REGEX_RULES
    ) {
      regexCount += 1;
      rules.push({
        id: DNR_ADULT_TLD_RULE_ID,
        priority: adultPriority,
        action: adultRedirectAction,
        condition: {
          regexFilter: ADULT_TLD_REGEX_FILTER,
          excludedRequestDomains: ['localhost', '127.0.0.1'],
          resourceTypes: ['main_frame'],
          isUrlFilterCaseSensitive: false,
        },
      });
    }

    if (
      adultContent.blockExplicitKeywords &&
      rules.length < DNR_MAX_TOTAL_RULES &&
      regexCount < DNR_MAX_REGEX_RULES
    ) {
      regexCount += 1;
      rules.push({
        id: DNR_ADULT_KEYWORD_RULE_ID,
        priority: adultPriority,
        action: adultRedirectAction,
        condition: {
          regexFilter: ADULT_KEYWORD_REGEX_FILTER,
          excludedRequestDomains: ['localhost', '127.0.0.1'],
          resourceTypes: ['main_frame'],
          isUrlFilterCaseSensitive: false,
        },
      });
    }

    if (adultContent.enforceSafeSearch) {
      SAFESEARCH_DNR_SPECS.forEach((spec, idx) => {
        if (rules.length >= DNR_MAX_TOTAL_RULES) return;
        rules.push({
          id: DNR_SAFESEARCH_ID_START + idx,
          priority: DNR_PRIORITY_SAFESEARCH,
          action: {
            type: 'redirect',
            redirect: {
              transform: {
                queryTransform: {
                  addOrReplaceParams: [
                    { key: spec.paramKey, value: spec.paramValue },
                  ],
                },
              },
            },
          },
          condition: {
            urlFilter: spec.urlFilter,
            resourceTypes: ['main_frame'],
            isUrlFilterCaseSensitive: false,
          },
        });
      });
    }
  }

  const scheduledDomains = scheduledBlock?.blockedDomains ?? [];
  let scheduledIndex = 0;
  for (const entry of scheduledDomains) {
    if (
      rules.length >= DNR_MAX_TOTAL_RULES ||
      scheduledIndex >= DNR_MAX_RULES_PER_BAND
    ) {
      break;
    }
    const condition = buildRuleCondition(entry);
    const isRegex = condition.regexFilter !== undefined;
    if (isRegex && regexCount >= DNR_MAX_REGEX_RULES) continue;
    if (isRegex) regexCount += 1;
    const safeExternalUrl = resolveSafeRedirectUrl(
      entry.redirectUrl,
      blocklist,
      exceptions,
      tempUnlocks,
      nowMs,
      whitelistOnlyMode,
      scheduledBlock,
      adultContent,
    );
    rules.push({
      id: DNR_SCHEDULED_BLOCK_ID_START + scheduledIndex,
      priority: computeDnrBlockPriority(entry, DNR_PRIORITY_SCHEDULED_BLOCK),
      action: {
        type: 'redirect',
        redirect: safeExternalUrl
          ? { url: safeExternalUrl }
          : {
              extensionPath: buildBlockedPageUrl(
                {
                  domain: entry.domain,
                  pathPrefix: entry.pathPrefix,
                  scheduleName: scheduledBlock?.scheduleName,
                },
                'scheduled_block',
              ),
            },
      },
      condition,
    });
    scheduledIndex += 1;
  }

  if (trackingMonitor?.enabled) {
    if (
      trackingMonitor.blockDetectedTrackers &&
      rules.length < DNR_MAX_TOTAL_RULES
    ) {
      rules.push({
        id: DNR_TRACKER_DOMAINS_RULE_ID,
        priority: DNR_PRIORITY_TRACKER_BLOCK,
        action: { type: 'block' },
        condition: {
          requestDomains: [...TRACKER_DOMAINS],
          domainType: 'thirdParty',
          resourceTypes: [
            'script',
            'xmlhttprequest',
            'image',
            'ping',
            'sub_frame',
            'other',
          ],
        },
      });
    }

    if (
      trackingMonitor.stripTrackingParams &&
      rules.length < DNR_MAX_TOTAL_RULES
    ) {
      rules.push({
        id: DNR_TRACKER_PARAMS_RULE_ID,
        priority: DNR_PRIORITY_TRACKER_PARAMS,
        action: {
          type: 'redirect',
          redirect: {
            transform: {
              queryTransform: {
                removeParams: [...TRACKING_QUERY_PARAMS],
              },
            },
          },
        },
        condition: {
          urlFilter: '*?*',
          resourceTypes: ['main_frame'],
        },
      });
    }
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
    const safeExternalUrl = resolveSafeRedirectUrl(
      entry.redirectUrl,
      blocklist,
      exceptions,
      tempUnlocks,
      nowMs,
      whitelistOnlyMode,
      scheduledBlock,
      adultContent,
    );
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

function resolveDefaultAlarmsApi(): AlarmsApiLike | null {
  try {
    const api = browser.alarms;
    if (
      api &&
      typeof api.create === 'function' &&
      typeof api.clear === 'function'
    ) {
      return api;
    }
  } catch {
    // Ignore when alarms API is unavailable.
  }
  return null;
}

/**
 * Coordinates MV3 `declarativeNetRequest` dynamic rules, temporary site
 * unlocks with alarm expiry, and open-tab redirect enforcement for Custom
 * Blocklist, Domain Exceptions, and External Redirects.
 */
export function createBlocklistEngine(options: BlocklistEngineOptions) {
  const { store } = options;
  const storageArea = options.storageArea ?? browser.storage.local;
  const dnrApi =
    options.dnrApi === undefined ? resolveDefaultDnrApi() : options.dnrApi;
  const tabsApi =
    options.tabsApi === undefined ? resolveDefaultTabsApi() : options.tabsApi;
  const alarmsApi =
    options.alarmsApi === undefined
      ? resolveDefaultAlarmsApi()
      : options.alarmsApi;
  const getExtensionUrl = options.getExtensionUrl ?? defaultGetExtensionUrl;
  const now = options.now ?? (() => new Date());

  const enqueueSync = createSerialQueue();
  const enqueueUnlockMutation = createSerialQueue();
  const TempUnlocksArraySchema = z.array(TempSiteUnlockSchema);

  async function getActiveTempUnlocks(
    nowDate: Date = now(),
  ): Promise<TempSiteUnlock[]> {
    const raw = await storageArea.get(BG_SITE_UNLOCKS_KEY);
    const parsed = TempUnlocksArraySchema.safeParse(raw[BG_SITE_UNLOCKS_KEY]);
    const list = parsed.success ? parsed.data : [];
    const nowMs = nowDate.getTime();
    const active = list.filter((entry) => entry.expiresAt > nowMs);
    if (active.length !== list.length) {
      await storageArea.set({ [BG_SITE_UNLOCKS_KEY]: active });
    }
    return active;
  }

  async function scheduleNextExpiryAlarm(
    activeUnlocks: readonly TempSiteUnlock[],
  ): Promise<void> {
    if (!alarmsApi) return;
    try {
      if (activeUnlocks.length === 0) {
        await alarmsApi.clear(ALARM_SITE_UNLOCK_EXPIRY);
        return;
      }
      const nextExpiry = Math.min(...activeUnlocks.map((u) => u.expiresAt));
      await alarmsApi.create(ALARM_SITE_UNLOCK_EXPIRY, {
        when: Math.max(now().getTime() + 1000, nextExpiry),
      });
    } catch {
      // Ignore alarm scheduling errors in restricted contexts.
    }
  }

  async function resolveActiveScheduledBlock(
    nowDate: Date,
  ): Promise<ActiveScheduledBlockContext | undefined> {
    const [schedules, profiles] = await Promise.all([
      store.getSchedules(),
      store.getProfiles(),
    ]);
    const active = findActiveSchedule(schedules, profiles, nowDate);
    if (!active) return undefined;
    if (!active.blockedDomains?.length && !active.enableWhitelistOnly) {
      return undefined;
    }
    return {
      scheduleName: active.name,
      blockedDomains: active.blockedDomains,
      enableWhitelistOnly: active.enableWhitelistOnly,
    };
  }

  function resolveDestinationUrl(
    evaluation: Extract<ReturnType<typeof evaluateCustomBlockForUrl>, { blocked: true }>,
  ): string {
    if (evaluation.effectiveRedirectUrl) return evaluation.effectiveRedirectUrl;
    if (evaluation.reason === 'blocklist') {
      return getExtensionUrl(buildBlockedPageUrl(evaluation.entry, 'blocklist'));
    }
    if (evaluation.reason === 'adult_content') {
      return getExtensionUrl(
        buildBlockedPageUrl({ domain: evaluation.domain }, 'adult_content'),
      );
    }
    if (evaluation.reason === 'scheduled_block') {
      return getExtensionUrl(
        buildBlockedPageUrl(
          {
            domain: evaluation.domain,
            pathPrefix: evaluation.entry.pathPrefix,
            scheduleName: evaluation.scheduleName,
          },
          'scheduled_block',
        ),
      );
    }
    return getExtensionUrl(
      buildBlockedPageUrl(
        {
          domain: evaluation.domain,
          scheduleName: evaluation.scheduleName,
        },
        'whitelist_only',
      ),
    );
  }

  async function enforceOpenTabs(
    blocklist: readonly CustomBlockEntry[],
    exceptions: readonly DomainExceptionEntry[],
    isPaused: boolean,
    tempUnlocks: readonly TempSiteUnlock[] = [],
    nowMs: number = now().getTime(),
    whitelistOnlyMode?: WhitelistOnlyModeConfig,
    scheduledBlock?: ActiveScheduledBlockContext,
    adultContent?: AdultContentConfig,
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
        tempUnlocks,
        nowMs,
        whitelistOnlyMode,
        scheduledBlock,
        adultContent,
      );
      if (!evaluation.blocked) continue;

      const destination = resolveDestinationUrl(evaluation);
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

  async function resolvePomodoroOverlay(
    settings: GlobalSettings,
    nowMs: number,
    baseScheduled: ActiveScheduledBlockContext | undefined,
  ): Promise<{
    isPaused: boolean;
    scheduledBlock: ActiveScheduledBlockContext | undefined;
  }> {
    let isPaused = settings.isPaused === true;
    let scheduledBlock = baseScheduled;
    const config = settings.pomodoro;
    if (!config || (!config.strictBlockDuringFocus && !config.pauseBlockingOnBreak)) {
      return { isPaused, scheduledBlock };
    }

    const raw = await storageArea.get(BG_POMODORO_STATE_KEY);
    const parsed = PomodoroRuntimeStateSchema.safeParse(raw[BG_POMODORO_STATE_KEY]);
    if (!parsed.success) return { isPaused, scheduledBlock };
    const pomo = parsed.data;
    const active =
      pomo.status === 'RUNNING' && (pomo.endsAt === null || pomo.endsAt > nowMs);
    if (!active) return { isPaused, scheduledBlock };

    if (pomo.phase === 'WORK' && config.strictBlockDuringFocus) {
      scheduledBlock = {
        scheduleName: scheduledBlock?.scheduleName ?? 'Pomodoro Focus',
        blockedDomains: scheduledBlock?.blockedDomains,
        enableWhitelistOnly: true,
      };
    } else if (
      (pomo.phase === 'SHORT_BREAK' || pomo.phase === 'LONG_BREAK') &&
      config.pauseBlockingOnBreak
    ) {
      isPaused = true;
    }

    return { isPaused, scheduledBlock };
  }

  async function runSync(): Promise<void> {
    const currentNow = now();
    const nowMs = currentNow.getTime();
    const [settings, blocklist, exceptions, tempUnlocks, baseScheduledBlock] =
      await Promise.all([
        store.getSettings(),
        store.getBlocklist(),
        store.getDomainExceptions(),
        getActiveTempUnlocks(currentNow),
        resolveActiveScheduledBlock(currentNow),
      ]);
    const { isPaused, scheduledBlock } = await resolvePomodoroOverlay(
      settings,
      nowMs,
      baseScheduledBlock,
    );
    const whitelistOnlyMode = settings.whitelistOnlyMode;
    const adultContent = settings.adultContent;
    const trackingMonitor = settings.trackingMonitor;
    const nextRules = buildDnrRules(
      blocklist,
      exceptions,
      isPaused,
      tempUnlocks,
      nowMs,
      whitelistOnlyMode,
      scheduledBlock,
      adultContent,
      trackingMonitor,
    );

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

    await scheduleNextExpiryAlarm(tempUnlocks);
    await enforceOpenTabs(
      blocklist,
      exceptions,
      isPaused,
      tempUnlocks,
      nowMs,
      whitelistOnlyMode,
      scheduledBlock,
      adultContent,
    );
  }

  const syncRules = enqueueSync(runSync);

  const mutateGrantTempUnlock = enqueueUnlockMutation(
    async (
      unlock: TempSiteUnlock,
      nowDate: Date = now(),
    ): Promise<TempSiteUnlock[]> => {
      const active = await getActiveTempUnlocks(nowDate);
      const filtered = active.filter(
        (entry) =>
          !(
            entry.domain === unlock.domain &&
            (entry.pathPrefix ?? undefined) === (unlock.pathPrefix ?? undefined)
          ),
      );
      const next = [...filtered, unlock];
      await storageArea.set({ [BG_SITE_UNLOCKS_KEY]: next });
      await scheduleNextExpiryAlarm(next);
      return next;
    },
  );

  async function grantTempUnlock(
    unlock: TempSiteUnlock,
    nowDate: Date = now(),
  ): Promise<TempSiteUnlock[]> {
    const next = await mutateGrantTempUnlock(unlock, nowDate);
    await syncRules();
    return next;
  }

  const mutateRevokeTempUnlock = enqueueUnlockMutation(
    async (
      domain: string,
      pathPrefix?: string,
      nowDate: Date = now(),
    ): Promise<TempSiteUnlock[]> => {
      const active = await getActiveTempUnlocks(nowDate);
      const next = active.filter(
        (entry) =>
          !(
            entry.domain === domain &&
            (entry.pathPrefix ?? undefined) === (pathPrefix ?? undefined)
          ),
      );
      await storageArea.set({ [BG_SITE_UNLOCKS_KEY]: next });
      await scheduleNextExpiryAlarm(next);
      return next;
    },
  );

  async function revokeTempUnlock(
    domain: string,
    pathPrefix?: string,
    nowDate: Date = now(),
  ): Promise<TempSiteUnlock[]> {
    const next = await mutateRevokeTempUnlock(domain, pathPrefix, nowDate);
    await syncRules();
    return next;
  }

  const mutateExpiryAlarm = enqueueUnlockMutation(
    async (nowDate: Date = now()): Promise<TempSiteUnlock[]> => {
      const active = await getActiveTempUnlocks(nowDate);
      await scheduleNextExpiryAlarm(active);
      return active;
    },
  );

  async function handleExpiryAlarm(
    nowDate: Date = now(),
  ): Promise<TempSiteUnlock[]> {
    const active = await mutateExpiryAlarm(nowDate);
    await syncRules();
    return active;
  }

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

    const currentNow = now();
    const nowMs = currentNow.getTime();
    const [settings, blocklist, exceptions, tempUnlocks, baseScheduledBlock] =
      await Promise.all([
        store.getSettings(),
        store.getBlocklist(),
        store.getDomainExceptions(),
        getActiveTempUnlocks(currentNow),
        resolveActiveScheduledBlock(currentNow),
      ]);
    const { isPaused, scheduledBlock } = await resolvePomodoroOverlay(
      settings,
      nowMs,
      baseScheduledBlock,
    );

    const evaluation = evaluateCustomBlockForUrl(
      targetUrl,
      blocklist,
      exceptions,
      isPaused,
      tempUnlocks,
      nowMs,
      settings.whitelistOnlyMode,
      scheduledBlock,
      settings.adultContent,
    );
    if (!evaluation.blocked) return false;

    const destination = resolveDestinationUrl(evaluation);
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
    getActiveTempUnlocks,
    grantTempUnlock,
    revokeTempUnlock,
    handleExpiryAlarm,
  };
}

export type BlocklistEngine = ReturnType<typeof createBlocklistEngine>;
