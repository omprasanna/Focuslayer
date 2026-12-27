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
  type IncognitoBlockingMode,
  type ScheduledDomainRule,
  type TempSiteUnlock,
  type ThreatProtectionConfig,
  type TrackingMonitorConfig,
  type WhitelistOnlyModeConfig,
} from '../types/index.ts';
import {
  ADULT_BLOCK_DOMAINS,
  ADULT_COMPOUND_HOST_REGEX_FILTERS,
  ADULT_KEYWORD_REGEX_FILTERS,
  ADULT_SAFE_EXCLUDED_DOMAINS,
  ADULT_TLD_REGEX_FILTER,
  SAFESEARCH_DNR_SPECS,
  applySafeSearchToUrl,
  classifyAdultPageContent,
  isPrivateOrLoopbackHost,
  isSafeContentScanHost,
} from '../utils/adultContentFilter.ts';
import {
  KNOWN_CRYPTOMINER_DOMAINS,
  KNOWN_MALWARE_DOMAINS,
  KNOWN_PHISHING_DOMAINS,
  KNOWN_SCAM_DOMAINS,
  KNOWN_THREAT_URL_RULES,
  type ThreatCategory,
  type ThreatRuleId,
  type ThreatSeverity,
} from '../utils/threatCatalog.ts';
import { matchBrowserTamperUrl } from '../utils/tamperProtection.ts';
import { getLocalDateKey } from '../storage/defaults.ts';
import {
  TRACKER_DOMAINS,
  TRACKING_QUERY_PARAMS,
} from '../utils/trackerCatalog.ts';
import {
  evaluateCustomBlockForUrl,
  extractRegistrableHost,
  isHostTemporarilyUnlocked,
  isLocalhostUrl,
  matchesDomainRule,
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
export const DNR_THREAT_BLOCK_ID_START = 36_000 as const;
export const DNR_THREAT_BLOCK_ID_END = 36_999 as const;
export const DNR_THREAT_PHISHING_RULE_ID = 36_000 as const;
export const DNR_THREAT_MALWARE_RULE_ID = 36_001 as const;
export const DNR_THREAT_CRYPTOMINER_MAIN_RULE_ID = 36_002 as const;
export const DNR_THREAT_CRYPTOMINER_SUB_RULE_ID = 36_003 as const;
export const DNR_THREAT_SCAM_RULE_ID = 36_004 as const;
export const DNR_THREAT_URL_RULE_ID_START = 36_100 as const;
export const DNR_MAX_RULES_PER_BAND = 5_000 as const;
export const DNR_MAX_TOTAL_RULES = 5_000 as const;
export const DNR_MAX_REGEX_RULES = 1_000 as const;

export const DNR_PRIORITY_WHITELIST_ONLY = 1 as const;
export const DNR_PRIORITY_WHITELIST_ONLY_ALLOW = 5 as const;
export const DNR_PRIORITY_CUSTOM_BLOCK = 10 as const;
export const DNR_PRIORITY_SCHEDULED_BLOCK = 9 as const;
export const DNR_PRIORITY_TRACKER_BLOCK = 20 as const;
export const DNR_PRIORITY_ADULT_BLOCK = 25 as const;
export const DNR_PRIORITY_THREAT_BLOCK = 28 as const;
export const DNR_PRIORITY_TRACKER_PARAMS = 6 as const;
export const DNR_PRIORITY_SAFESEARCH = 22 as const;
export const DNR_PRIORITY_DOMAIN_EXCEPTION = 100 as const;
export const DNR_PRIORITY_ADULT_STRICT = 120 as const;
export const DNR_PRIORITY_THREAT_STRICT = 125 as const;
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
  isRegexSupported?: (regexOptions: {
    regex: string;
    isCaseSensitive?: boolean;
  }) => Promise<{ isSupported: boolean; reason?: string }>;
}

export interface TabsApiLike {
  query(queryInfo: Browser.tabs.QueryInfo): Promise<Browser.tabs.Tab[]>;
  update(
    tabId: number,
    updateProperties: Browser.tabs.UpdateProperties,
  ): Promise<Browser.tabs.Tab | undefined>;
  remove?: (tabId: number) => Promise<void>;
}

export interface WindowsApiLike {
  getAll(queryOptions?: Browser.windows.QueryOptions): Promise<Browser.windows.Window[]>;
  remove(windowId: number): Promise<void>;
}

export interface AlarmsApiLike {
  create(name: string, alarmInfo: Browser.alarms.AlarmCreateInfo): Promise<void> | void;
  clear(name?: string): Promise<boolean> | boolean;
}

export interface ThreatBlockedEventPayload {
  tabId: number;
  url: string;
  domain: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  rule: ThreatRuleId;
  label: string;
}

export interface BlocklistEngineOptions {
  store: StorageStore;
  storageArea?: StorageAreaLike;
  dnrApi?: DnrApiLike | null;
  tabsApi?: TabsApiLike | null;
  windowsApi?: WindowsApiLike | null;
  alarmsApi?: AlarmsApiLike | null;
  getExtensionUrl?: (path: string) => string;
  now?: () => Date;
  onThreatBlocked?: (payload: ThreatBlockedEventPayload) => Promise<void> | void;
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
    (id >= DNR_TRACKER_BLOCK_ID_START && id <= DNR_TRACKER_BLOCK_ID_END) ||
    (id >= DNR_THREAT_BLOCK_ID_START && id <= DNR_THREAT_BLOCK_ID_END)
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
        threatCategory?: ThreatCategory;
        threatRule?: ThreatRuleId;
        threatLabel?: string;
      },
  reason:
    | 'blocklist'
    | 'scheduled_block'
    | 'whitelist_only'
    | 'adult_content'
    | 'threat'
    | 'incognito_blocked'
    | 'tamper_guard' = 'blocklist',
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
  if ('threatCategory' in entry && entry.threatCategory) {
    params.set('threatCategory', entry.threatCategory);
  }
  if ('threatRule' in entry && entry.threatRule) {
    params.set('threatRule', entry.threatRule);
  }
  if ('threatLabel' in entry && entry.threatLabel?.trim()) {
    params.set('threatLabel', entry.threatLabel.trim());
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
  threatProtection?: ThreatProtectionConfig,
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
    threatProtection,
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
  threatProtection?: ThreatProtectionConfig,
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
      threatProtection,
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

    if (adultContent.blockExplicitKeywords) {
      ADULT_KEYWORD_REGEX_FILTERS.forEach((pattern, idx) => {
        if (
          rules.length >= DNR_MAX_TOTAL_RULES ||
          regexCount >= DNR_MAX_REGEX_RULES
        ) {
          return;
        }
        regexCount += 1;
        rules.push({
          id: DNR_ADULT_KEYWORD_RULE_ID + idx,
          priority: adultPriority,
          action: adultRedirectAction,
          condition: {
            regexFilter: pattern,
            excludedRequestDomains: ['localhost', '127.0.0.1'],
            resourceTypes: ['main_frame'],
            isUrlFilterCaseSensitive: false,
          },
        });
      });

      const compoundStartId =
        DNR_ADULT_KEYWORD_RULE_ID + ADULT_KEYWORD_REGEX_FILTERS.length;
      ADULT_COMPOUND_HOST_REGEX_FILTERS.forEach((pattern, idx) => {
        if (
          rules.length >= DNR_MAX_TOTAL_RULES ||
          regexCount >= DNR_MAX_REGEX_RULES
        ) {
          return;
        }
        regexCount += 1;
        rules.push({
          id: compoundStartId + idx,
          priority: adultPriority,
          action: adultRedirectAction,
          condition: {
            regexFilter: pattern,
            excludedRequestDomains: [...ADULT_SAFE_EXCLUDED_DOMAINS],
            resourceTypes: ['main_frame'],
            isUrlFilterCaseSensitive: false,
          },
        });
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

  // Reserve and emit Threat Protection DNR rules (36_000..36_999)
  if (threatProtection?.enabled) {
    const threatPriority = threatProtection.allowExceptions
      ? DNR_PRIORITY_THREAT_BLOCK
      : DNR_PRIORITY_THREAT_STRICT;

    if (
      threatProtection.blockPhishing &&
      KNOWN_PHISHING_DOMAINS.length > 0 &&
      rules.length < DNR_MAX_TOTAL_RULES
    ) {
      rules.push({
        id: DNR_THREAT_PHISHING_RULE_ID,
        priority: threatPriority,
        action: {
          type: 'redirect',
          redirect: {
            extensionPath: buildBlockedPageUrl(
              {
                threatCategory: 'phishing',
                threatRule: 'catalog_domain',
                threatLabel: 'Known phishing domain',
              },
              'threat',
            ),
          },
        },
        condition: {
          requestDomains: [...KNOWN_PHISHING_DOMAINS],
          resourceTypes: ['main_frame'],
        },
      });
    }

    if (
      threatProtection.blockMalware &&
      KNOWN_MALWARE_DOMAINS.length > 0 &&
      rules.length < DNR_MAX_TOTAL_RULES
    ) {
      rules.push({
        id: DNR_THREAT_MALWARE_RULE_ID,
        priority: threatPriority,
        action: {
          type: 'redirect',
          redirect: {
            extensionPath: buildBlockedPageUrl(
              {
                threatCategory: 'malware',
                threatRule: 'catalog_domain',
                threatLabel: 'Known malware domain',
              },
              'threat',
            ),
          },
        },
        condition: {
          requestDomains: [...KNOWN_MALWARE_DOMAINS],
          resourceTypes: ['main_frame'],
        },
      });
    }

    if (
      threatProtection.blockCryptominers &&
      KNOWN_CRYPTOMINER_DOMAINS.length > 0
    ) {
      if (rules.length < DNR_MAX_TOTAL_RULES) {
        rules.push({
          id: DNR_THREAT_CRYPTOMINER_MAIN_RULE_ID,
          priority: threatPriority,
          action: {
            type: 'redirect',
            redirect: {
              extensionPath: buildBlockedPageUrl(
                {
                  threatCategory: 'cryptominer',
                  threatRule: 'catalog_domain',
                  threatLabel: 'Known browser cryptominer domain',
                },
                'threat',
              ),
            },
          },
          condition: {
            requestDomains: [...KNOWN_CRYPTOMINER_DOMAINS],
            resourceTypes: ['main_frame'],
          },
        });
      }
      if (rules.length < DNR_MAX_TOTAL_RULES) {
        rules.push({
          id: DNR_THREAT_CRYPTOMINER_SUB_RULE_ID,
          priority: threatPriority,
          action: { type: 'block' },
          condition: {
            requestDomains: [...KNOWN_CRYPTOMINER_DOMAINS],
            resourceTypes: [
              'script',
              'xmlhttprequest',
              'sub_frame',
              'websocket',
              'other',
            ],
          },
        });
      }
    }

    if (
      threatProtection.blockScams &&
      KNOWN_SCAM_DOMAINS.length > 0 &&
      rules.length < DNR_MAX_TOTAL_RULES
    ) {
      rules.push({
        id: DNR_THREAT_SCAM_RULE_ID,
        priority: threatPriority,
        action: {
          type: 'redirect',
          redirect: {
            extensionPath: buildBlockedPageUrl(
              {
                threatCategory: 'scam',
                threatRule: 'catalog_domain',
                threatLabel: 'Known scam domain',
              },
              'threat',
            ),
          },
        },
        condition: {
          requestDomains: [...KNOWN_SCAM_DOMAINS],
          resourceTypes: ['main_frame'],
        },
      });
    }

    KNOWN_THREAT_URL_RULES.forEach((urlRule, idx) => {
      if (rules.length >= DNR_MAX_TOTAL_RULES) return;
      const enabledForCategory =
        (urlRule.category === 'phishing' && threatProtection.blockPhishing) ||
        (urlRule.category === 'malware' && threatProtection.blockMalware) ||
        (urlRule.category === 'cryptominer' &&
          threatProtection.blockCryptominers) ||
        (urlRule.category === 'scam' && threatProtection.blockScams);
      if (!enabledForCategory) return;

      rules.push({
        id: DNR_THREAT_URL_RULE_ID_START + idx,
        priority: threatPriority + 1,
        action: {
          type: 'redirect',
          redirect: {
            extensionPath: buildBlockedPageUrl(
              {
                domain: urlRule.domain,
                threatCategory: urlRule.category,
                threatRule: 'catalog_url',
                threatLabel: urlRule.label,
              },
              'threat',
            ),
          },
        },
        condition: {
          urlFilter: `||${urlRule.domain}${urlRule.pathPrefix}`,
          resourceTypes: ['main_frame'],
          isUrlFilterCaseSensitive: false,
        },
      });
    });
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
      threatProtection,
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
      threatProtection,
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

function resolveDefaultWindowsApi(): WindowsApiLike | null {
  try {
    const api = browser.windows;
    if (
      api &&
      typeof api.getAll === 'function' &&
      typeof api.remove === 'function'
    ) {
      return api;
    }
  } catch {
    // Ignore when windows API is unavailable.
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
  const windowsApi =
    options.windowsApi === undefined
      ? resolveDefaultWindowsApi()
      : options.windowsApi;
  const alarmsApi =
    options.alarmsApi === undefined
      ? resolveDefaultAlarmsApi()
      : options.alarmsApi;
  const getExtensionUrl = options.getExtensionUrl ?? defaultGetExtensionUrl;
  const now = options.now ?? (() => new Date());
  const onThreatBlocked = options.onThreatBlocked;

  const enqueueSync = createSerialQueue();
  const enqueueUnlockMutation = createSerialQueue();
  const TempUnlocksArraySchema = z.array(TempSiteUnlockSchema);
  const detectedAdultHosts = new Set<string>();
  const recentTamperDedup = new Map<string, number>();
  let extensionSettingsBypassUntil = 0;

  function grantExtensionSettingsBypass(durationMs: number = 60_000): void {
    extensionSettingsBypassUntil = Math.max(
      extensionSettingsBypassUntil,
      now().getTime() + durationMs,
    );
  }

  function isTamperGuardActive(
    settings: GlobalSettings,
    nowDate: Date,
    hasScheduleOrStrictPomodoro: boolean,
    isPaused: boolean,
  ): boolean {
    if (isPaused || !settings.tamperProtection?.enabled) return false;
    const nowMs = nowDate.getTime();
    if (nowMs < extensionSettingsBypassUntil) return false;
    if (!settings.tamperProtection.onlyWhileLockedOrScheduled) return true;

    const lock = settings.frictionLock;
    const hasLock =
      lock.pinHash !== null || lock.cooldownSeconds > 0 || lock.phraseLockEnabled;
    const isLocked =
      hasLock && (lock.unlockedUntil === null || lock.unlockedUntil <= nowMs);
    return isLocked || hasScheduleOrStrictPomodoro;
  }

  async function enforceTamperGuardOnTab(
    tabId: number,
    urlStr: string,
    settings: GlobalSettings,
    nowDate: Date,
    hasScheduleOrStrictPomodoro: boolean,
    isPaused: boolean,
  ): Promise<boolean> {
    if (
      !tabsApi ||
      !isTamperGuardActive(
        settings,
        nowDate,
        hasScheduleOrStrictPomodoro,
        isPaused,
      )
    ) {
      return false;
    }
    const config = settings.tamperProtection!;
    const match = matchBrowserTamperUrl(urlStr, {
      blockExtensionsPage: config.blockExtensionsPage,
      blockDeveloperToolsPages: config.blockDeveloperToolsPages,
    });
    if (!match.matched) return false;

    const destination = getExtensionUrl(
      buildBlockedPageUrl(
        {
          domain: match.targetLabel,
          label: 'Tamper & Uninstall Protection',
        },
        'tamper_guard',
      ),
    );
    try {
      await tabsApi.update(tabId, { url: destination });
    } catch {
      return false;
    }

    if (config.logTamperAttempts) {
      const nowMs = nowDate.getTime();
      const dedupKey = `${match.category}:${match.sanitizedUrl}`;
      const lastTs = recentTamperDedup.get(dedupKey);
      if (lastTs === undefined || nowMs - lastTs >= 10_000) {
        recentTamperDedup.set(dedupKey, nowMs);
        try {
          await store.recordTamperAttempt(
            {
              id: crypto.randomUUID(),
              timestamp: nowDate.toISOString(),
              dateKey: getLocalDateKey(nowDate),
              category: match.category,
              targetLabel: match.targetLabel,
              sanitizedUrl: match.sanitizedUrl,
            },
            nowDate,
          );
        } catch {
          // Ignore non-fatal logging errors.
        }
      }
    }
    return true;
  }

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
    if (evaluation.reason === 'threat') {
      return getExtensionUrl(
        buildBlockedPageUrl(
          {
            domain: evaluation.domain,
            threatCategory: evaluation.threatCategory,
            threatRule: evaluation.threatRule,
            threatLabel: evaluation.threatLabel,
          },
          'threat',
        ),
      );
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
    threatProtection?: ThreatProtectionConfig,
    incognitoMode?: IncognitoBlockingMode | null,
    skipHandledIncognito = false,
    settingsForTamper?: GlobalSettings,
    hasScheduleForTamper = false,
  ): Promise<number> {
    if (isPaused || !tabsApi) return 0;

    let tabs: Browser.tabs.Tab[] = [];
    try {
      tabs = await tabsApi.query({});
    } catch {
      return 0;
    }

    const effectiveIncognitoMode: IncognitoBlockingMode | null =
      incognitoMode !== undefined
        ? incognitoMode
        : adultContent?.enabled && adultContent.blockIncognito
          ? 'close_windows'
          : null;

    let redirected = 0;
    for (const tab of tabs) {
      if (typeof tab.id !== 'number' || !tab.url) continue;
      if (tab.incognito) {
        if (effectiveIncognitoMode === 'close_windows') {
          if (skipHandledIncognito) continue;
          await closeOrBlockIncognitoTab(tab.id);
          redirected += 1;
          continue;
        }
        if (effectiveIncognitoMode === 'block_page') {
          if (skipHandledIncognito) continue;
          if (!isExtensionTab(tab)) {
            await redirectIncognitoTabToBlockedPage(tab.id);
            redirected += 1;
          }
          continue;
        }
      }
      if (settingsForTamper) {
        const guarded = await enforceTamperGuardOnTab(
          tab.id,
          tab.url,
          settingsForTamper,
          new Date(nowMs),
          hasScheduleForTamper,
          isPaused,
        );
        if (guarded) {
          redirected += 1;
          continue;
        }
      }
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
        threatProtection,
      );
      const host = extractRegistrableHost(tab.url);
      if (
        !evaluation.blocked &&
        !evaluation.tempUnlock &&
        !(evaluation.exemptedBy && adultContent?.allowExceptions) &&
        host &&
        adultContent?.enabled &&
        adultContent.scanPageContent !== false &&
        detectedAdultHosts.has(host)
      ) {
        const safeAdultRedirect = resolveSafeRedirectUrl(
          adultContent.redirectUrl,
          blocklist,
          exceptions,
          tempUnlocks,
          nowMs,
          whitelistOnlyMode,
          scheduledBlock,
          adultContent,
          threatProtection,
        );
        const dest =
          safeAdultRedirect ??
          getExtensionUrl(
            buildBlockedPageUrl(
              { domain: host, label: 'Smart Page Content Filter' },
              'adult_content',
            ),
          );
        if (dest !== tab.url) {
          try {
            await tabsApi.update(tab.id, { url: dest });
            redirected += 1;
          } catch {
            // Tab may have closed between query and update.
          }
        }
        continue;
      }
      if (!evaluation.blocked) {
        const safeUrl = applySafeSearchToUrl(tab.url, adultContent);
        if (safeUrl && safeUrl !== tab.url) {
          try {
            await tabsApi.update(tab.id, { url: safeUrl });
            redirected += 1;
          } catch {
            // Tab may have closed between query and update.
          }
        }
        continue;
      }

      const destination = resolveDestinationUrl(evaluation);
      if (destination === tab.url) continue;

      try {
        await tabsApi.update(tab.id, { url: destination });
        redirected += 1;
        if (evaluation.reason === 'threat' && onThreatBlocked) {
          await onThreatBlocked({
            tabId: tab.id,
            url: tab.url,
            domain: evaluation.domain,
            category: evaluation.threatCategory,
            severity: evaluation.threatSeverity,
            rule: evaluation.threatRule,
            label: evaluation.threatLabel,
          });
        }
      } catch {
        // Tab may have closed between query and update.
      }
    }

    return redirected;
  }

  function isExtensionBlockedPageUrl(url: string | undefined): boolean {
    if (!url) return false;
    try {
      const originPrefix = getExtensionUrl('');
      if (!originPrefix) return false;
      const normalizedPrefix = originPrefix.endsWith('/')
        ? originPrefix
        : `${originPrefix}/`;
      return url.startsWith(normalizedPrefix);
    } catch {
      return false;
    }
  }

  function isExtensionTab(
    tab: { url?: string; pendingUrl?: string } | undefined,
    changeInfoUrl?: string,
  ): boolean {
    return (
      isExtensionBlockedPageUrl(changeInfoUrl) ||
      isExtensionBlockedPageUrl(tab?.url) ||
      isExtensionBlockedPageUrl(tab?.pendingUrl)
    );
  }

  async function redirectIncognitoTabToBlockedPage(
    tabId: number,
  ): Promise<void> {
    if (!tabsApi) return;
    try {
      await tabsApi.update(tabId, {
        url: getExtensionUrl(buildBlockedPageUrl({}, 'incognito_blocked')),
      });
    } catch {
      // Ignore if tab closed before redirect.
    }
  }

  async function closeOrBlockIncognitoTab(tabId: number): Promise<void> {
    if (tabsApi?.remove) {
      try {
        await tabsApi.remove(tabId);
        return;
      } catch {
        // Fallback to redirecting to the blocked page below.
      }
    }
    await redirectIncognitoTabToBlockedPage(tabId);
  }

  function resolveEffectiveIncognitoMode(
    settings: GlobalSettings,
    hasActiveScheduleOrStrictPomodoro: boolean,
    isPaused: boolean,
  ): IncognitoBlockingMode | null {
    if (isPaused) return null;
    if (settings.adultContent?.enabled && settings.adultContent.blockIncognito) {
      return 'close_windows';
    }
    const standalone = settings.incognitoBlocking;
    if (!standalone?.enabled) return null;
    if (
      standalone.blockDuringSchedulesOnly &&
      !hasActiveScheduleOrStrictPomodoro
    ) {
      return null;
    }
    return standalone.mode;
  }

  async function resolveScheduleFlagForIncognito(
    settings: GlobalSettings,
    nowDate: Date,
    scheduledBlock?: ActiveScheduledBlockContext,
  ): Promise<boolean> {
    if (scheduledBlock) return true;
    if (
      !settings.incognitoBlocking?.enabled ||
      !settings.incognitoBlocking.blockDuringSchedulesOnly
    ) {
      return false;
    }
    const [schedules, profiles] = await Promise.all([
      store.getSchedules(),
      store.getProfiles(),
    ]);
    return findActiveSchedule(schedules, profiles, nowDate) !== undefined;
  }

  async function resolveCurrentIncognitoMode(
    settings: GlobalSettings,
    nowDate: Date = now(),
    scheduledBlock?: ActiveScheduledBlockContext,
    isPausedOverride?: boolean,
  ): Promise<IncognitoBlockingMode | null> {
    const isPaused = isPausedOverride ?? settings.isPaused === true;
    if (isPaused) return null;
    if (settings.adultContent?.enabled && settings.adultContent.blockIncognito) {
      return 'close_windows';
    }
    if (!settings.incognitoBlocking?.enabled) return null;
    const hasSchedule = await resolveScheduleFlagForIncognito(
      settings,
      nowDate,
      scheduledBlock,
    );
    return resolveEffectiveIncognitoMode(settings, hasSchedule, isPaused);
  }

  async function enforceIncognitoBlock(
    effectiveMode: IncognitoBlockingMode | null,
  ): Promise<number> {
    if (!effectiveMode || effectiveMode === 'enforce_rules') {
      return 0;
    }

    if (effectiveMode === 'block_page') {
      if (!tabsApi) return 0;
      let redirectedCount = 0;
      try {
        const tabs = await tabsApi.query({});
        for (const tab of tabs) {
          if (
            tab.incognito &&
            typeof tab.id === 'number' &&
            !isExtensionTab(tab)
          ) {
            await redirectIncognitoTabToBlockedPage(tab.id);
            redirectedCount += 1;
          }
        }
      } catch {
        // Ignore tabs query errors.
      }
      return redirectedCount;
    }

    let closedCount = 0;
    if (windowsApi) {
      try {
        const windows = await windowsApi.getAll();
        for (const win of windows) {
          if (win.incognito && typeof win.id === 'number') {
            try {
              await windowsApi.remove(win.id);
              closedCount += 1;
            } catch {
              // Window may have already closed.
            }
          }
        }
      } catch {
        // Ignore windows query errors.
      }
    }

    if (tabsApi) {
      try {
        const tabs = await tabsApi.query({});
        for (const tab of tabs) {
          if (tab.incognito && typeof tab.id === 'number') {
            await closeOrBlockIncognitoTab(tab.id);
            closedCount += 1;
          }
        }
      } catch {
        // Ignore tabs query errors.
      }
    }

    return closedCount;
  }

  async function handleIncognitoWindowCreated(
    win: Browser.windows.Window,
  ): Promise<boolean> {
    if (!win.incognito || typeof win.id !== 'number') return false;
    const settings = await store.getSettings();
    const baseScheduled = await resolveActiveScheduledBlock(now());
    const { isPaused, scheduledBlock } = await resolvePomodoroOverlay(
      settings,
      now().getTime(),
      baseScheduled,
    );
    const mode = await resolveCurrentIncognitoMode(
      settings,
      now(),
      scheduledBlock,
      isPaused,
    );
    if (mode !== 'close_windows') {
      return false;
    }
    if (windowsApi) {
      try {
        await windowsApi.remove(win.id);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async function handleIncognitoTabCreated(
    tab: Browser.tabs.Tab,
  ): Promise<boolean> {
    if (!tab.incognito || typeof tab.id !== 'number') return false;
    const settings = await store.getSettings();
    const baseScheduled = await resolveActiveScheduledBlock(now());
    const { isPaused, scheduledBlock } = await resolvePomodoroOverlay(
      settings,
      now().getTime(),
      baseScheduled,
    );
    const mode = await resolveCurrentIncognitoMode(
      settings,
      now(),
      scheduledBlock,
      isPaused,
    );
    if (!mode || mode === 'enforce_rules') {
      return false;
    }
    if (mode === 'block_page') {
      if (isExtensionTab(tab)) return false;
      await redirectIncognitoTabToBlockedPage(tab.id);
      return true;
    }
    if (typeof tab.windowId === 'number' && windowsApi) {
      try {
        await windowsApi.remove(tab.windowId);
        return true;
      } catch {
        // Fallback to closing/blocking the individual tab below.
      }
    }
    await closeOrBlockIncognitoTab(tab.id);
    return true;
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
    const threatProtection = settings.threatProtection;
    if (!adultContent?.enabled || adultContent.scanPageContent === false) {
      detectedAdultHosts.clear();
    } else if (adultContent.allowExceptions) {
      const enabledExceptions = exceptions.filter((exc) => exc.enabled);
      for (const detectedHost of detectedAdultHosts) {
        if (
          enabledExceptions.some((exc) =>
            matchesDomainRule(`https://${detectedHost}/`, exc),
          )
        ) {
          detectedAdultHosts.delete(detectedHost);
        }
      }
    }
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
      threatProtection,
    );

    if (dnrApi) {
      let rulesToApply = nextRules;
      if (typeof dnrApi.isRegexSupported === 'function') {
        const filtered: DnrRule[] = [];
        for (const rule of nextRules) {
          const regex = rule.condition.regexFilter;
          if (!regex) {
            filtered.push(rule);
            continue;
          }
          try {
            const check = await dnrApi.isRegexSupported({
              regex,
              isCaseSensitive: rule.condition.isUrlFilterCaseSensitive ?? false,
            });
            if (check.isSupported) {
              filtered.push(rule);
            } else {
              console.warn(
                `[FocusLayer] Skipping unsupported DNR regex rule #${rule.id}: ${check.reason ?? 'unknown'}`,
              );
            }
          } catch {
            filtered.push(rule);
          }
        }
        rulesToApply = filtered;
      }

      try {
        const existingRules = await dnrApi.getDynamicRules();
        const removeRuleIds = existingRules
          .map((rule) => rule.id)
          .filter(isManagedRuleId);
        await dnrApi.updateDynamicRules({
          removeRuleIds,
          addRules: rulesToApply,
        });
      } catch (err) {
        console.error(
          '[FocusLayer] Failed to sync declarativeNetRequest rules, retrying without regexFilter rules:',
          err,
        );
        try {
          const existingRules = await dnrApi.getDynamicRules();
          const removeRuleIds = existingRules
            .map((rule) => rule.id)
            .filter(isManagedRuleId);
          const nonRegexRules = rulesToApply.filter(
            (rule) => !rule.condition.regexFilter,
          );
          await dnrApi.updateDynamicRules({
            removeRuleIds,
            addRules: nonRegexRules,
          });
        } catch (retryErr) {
          console.error(
            '[FocusLayer] Retry sync of non-regex declarativeNetRequest rules failed:',
            retryErr,
          );
        }
      }
    }

    await scheduleNextExpiryAlarm(tempUnlocks);
    const effectiveIncognitoMode = await resolveCurrentIncognitoMode(
      settings,
      currentNow,
      scheduledBlock,
      isPaused,
    );
    await enforceIncognitoBlock(effectiveIncognitoMode);
    await enforceOpenTabs(
      blocklist,
      exceptions,
      isPaused,
      tempUnlocks,
      nowMs,
      whitelistOnlyMode,
      scheduledBlock,
      adultContent,
      threatProtection,
      effectiveIncognitoMode,
      true,
      settings,
      Boolean(scheduledBlock) ||
        (settings.tamperProtection?.enabled === true &&
          settings.tamperProtection.onlyWhileLockedOrScheduled &&
          (await hasAnyActiveSchedule(currentNow))),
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

  async function handleContentAdultDetected(
    tabId: number,
    urlStr: string,
    _signals: readonly string[] = [],
  ): Promise<{ blocked: boolean; redirectUrl: string | null }> {
    const host = extractRegistrableHost(urlStr);
    if (
      !host ||
      !/^https?:\/\//i.test(urlStr) ||
      isPrivateOrLoopbackHost(host) ||
      isSafeContentScanHost(host)
    ) {
      return { blocked: false, redirectUrl: null };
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
    const adultContent = settings.adultContent;
    if (
      isPaused ||
      !adultContent?.enabled ||
      adultContent.scanPageContent === false
    ) {
      return { blocked: false, redirectUrl: null };
    }

    // Respect active temporary site unlocks and exceptions (when allowed)
    if (isHostTemporarilyUnlocked(urlStr, tempUnlocks, nowMs) !== undefined) {
      return { blocked: false, redirectUrl: null };
    }
    if (adultContent.allowExceptions) {
      const evalExc = evaluateCustomBlockForUrl(
        urlStr,
        [],
        exceptions,
        false,
        tempUnlocks,
        nowMs,
      );
      if (!evalExc.blocked && evalExc.exemptedBy) {
        return { blocked: false, redirectUrl: null };
      }
    }

    detectedAdultHosts.add(host);
    const safeAdultRedirect = resolveSafeRedirectUrl(
      adultContent.redirectUrl,
      blocklist,
      exceptions,
      tempUnlocks,
      nowMs,
      settings.whitelistOnlyMode,
      scheduledBlock,
      adultContent,
      settings.threatProtection,
    );
    const destination =
      safeAdultRedirect ??
      getExtensionUrl(
        buildBlockedPageUrl(
          { domain: host, label: 'Smart Page Content Filter' },
          'adult_content',
        ),
      );
    if (tabsApi) {
      try {
        await tabsApi.update(tabId, { url: destination });
      } catch {
        // Tab may have closed before redirect.
      }
    }
    return { blocked: true, redirectUrl: destination };
  }

  async function handleTabUpdated(
    tabId: number,
    changeInfo: { url?: string; status?: string; title?: string },
    tab?: Browser.tabs.Tab,
  ): Promise<boolean> {
    if (tab?.incognito) {
      const currentNow = now();
      const [settings, baseScheduled] = await Promise.all([
        store.getSettings(),
        resolveActiveScheduledBlock(currentNow),
      ]);
      const { isPaused, scheduledBlock } = await resolvePomodoroOverlay(
        settings,
        currentNow.getTime(),
        baseScheduled,
      );
      const incognitoMode = await resolveCurrentIncognitoMode(
        settings,
        currentNow,
        scheduledBlock,
        isPaused,
      );
      if (incognitoMode === 'close_windows') {
        await handleIncognitoTabCreated(tab);
        return true;
      }
      if (incognitoMode === 'block_page') {
        if (!isExtensionTab(tab, changeInfo.url)) {
          await redirectIncognitoTabToBlockedPage(tabId);
          return true;
        }
        return false;
      }
    }

    const targetUrl =
      changeInfo.url ??
      (changeInfo.status === 'loading' ? tab?.url : undefined);
    const titleUrl =
      !targetUrl && changeInfo.title && tab?.url ? tab.url : undefined;

    // Fast path for title-only updates: run pure local classifier FIRST so
    // benign pages cause zero storage reads.
    if (titleUrl && /^https?:\/\//i.test(titleUrl)) {
      const classification = classifyAdultPageContent({
        url: titleUrl,
        title: changeInfo.title,
      });
      if (!classification.isAdult) {
        return false;
      }
      const res = await handleContentAdultDetected(
        tabId,
        titleUrl,
        classification.signals,
      );
      return res.blocked;
    }

    if (!targetUrl || !tabsApi) {
      return false;
    }

    // Fast tamper guard check BEFORE the http(s)-only gate so chrome:// / about:
    // extension and settings pages are guarded reliably.
    if (!/^https?:\/\//i.test(targetUrl)) {
      const lowered = targetUrl.toLowerCase();
      if (
        lowered.startsWith('chrome://') ||
        lowered.startsWith('edge://') ||
        lowered.startsWith('brave://') ||
        lowered.startsWith('opera://') ||
        lowered.startsWith('vivaldi://') ||
        lowered.startsWith('about:')
      ) {
        const currentNow = now();
        const [settings, baseScheduled] = await Promise.all([
          store.getSettings(),
          resolveActiveScheduledBlock(currentNow),
        ]);
        const { isPaused, scheduledBlock } = await resolvePomodoroOverlay(
          settings,
          currentNow.getTime(),
          baseScheduled,
        );
        const hasSched =
          Boolean(scheduledBlock) ||
          (settings.tamperProtection?.enabled === true &&
            settings.tamperProtection.onlyWhileLockedOrScheduled &&
            (await hasAnyActiveSchedule(currentNow)));
        return enforceTamperGuardOnTab(
          tabId,
          targetUrl,
          settings,
          currentNow,
          hasSched,
          isPaused,
        );
      }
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
      settings.threatProtection,
    );
    if (!evaluation.blocked) {
      const host = extractRegistrableHost(targetUrl);
      if (
        !isPaused &&
        host &&
        settings.adultContent?.enabled &&
        settings.adultContent.scanPageContent !== false &&
        detectedAdultHosts.has(host)
      ) {
        const cachedRes = await handleContentAdultDetected(tabId, targetUrl, [
          'cached_host',
        ]);
        if (cachedRes.blocked) return true;
      }
      if (!isPaused) {
        const safeUrl = applySafeSearchToUrl(targetUrl, settings.adultContent);
        if (safeUrl && safeUrl !== targetUrl) {
          try {
            await tabsApi.update(tabId, { url: safeUrl });
            return true;
          } catch {
            return false;
          }
        }
      }
      return false;
    }

    const destination = resolveDestinationUrl(evaluation);
    if (destination === targetUrl) return false;

    try {
      await tabsApi.update(tabId, { url: destination });
      if (evaluation.reason === 'threat' && onThreatBlocked) {
        await onThreatBlocked({
          tabId,
          url: targetUrl,
          domain: evaluation.domain,
          category: evaluation.threatCategory,
          severity: evaluation.threatSeverity,
          rule: evaluation.threatRule,
          label: evaluation.threatLabel,
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function hasAnyActiveSchedule(nowDate: Date): Promise<boolean> {
    const [schedules, profiles] = await Promise.all([
      store.getSchedules(),
      store.getProfiles(),
    ]);
    return findActiveSchedule(schedules, profiles, nowDate) !== undefined;
  }

  async function handleTabCreated(tab: Browser.tabs.Tab): Promise<boolean> {
    if (tab.incognito) {
      const handled = await handleIncognitoTabCreated(tab);
      if (handled) return true;
    }
    const candidateUrl =
      (tab as Browser.tabs.Tab & { pendingUrl?: string }).pendingUrl ?? tab.url;
    if (!candidateUrl || typeof tab.id !== 'number') return false;
    const lowered = candidateUrl.toLowerCase();
    if (
      !lowered.startsWith('chrome://') &&
      !lowered.startsWith('edge://') &&
      !lowered.startsWith('brave://') &&
      !lowered.startsWith('opera://') &&
      !lowered.startsWith('vivaldi://') &&
      !lowered.startsWith('about:')
    ) {
      return false;
    }
    const currentNow = now();
    const [settings, baseScheduled] = await Promise.all([
      store.getSettings(),
      resolveActiveScheduledBlock(currentNow),
    ]);
    const { isPaused, scheduledBlock } = await resolvePomodoroOverlay(
      settings,
      currentNow.getTime(),
      baseScheduled,
    );
    const hasSched =
      Boolean(scheduledBlock) ||
      (settings.tamperProtection?.enabled === true &&
        settings.tamperProtection.onlyWhileLockedOrScheduled &&
        (await hasAnyActiveSchedule(currentNow)));
    return enforceTamperGuardOnTab(
      tab.id,
      candidateUrl,
      settings,
      currentNow,
      hasSched,
      isPaused,
    );
  }

  return {
    syncRules,
    enforceOpenTabs,
    enforceIncognitoBlock,
    handleIncognitoWindowCreated,
    handleIncognitoTabCreated,
    handleTabCreated,
    handleContentAdultDetected,
    handleTabUpdated,
    grantExtensionSettingsBypass,
    getActiveTempUnlocks,
    grantTempUnlock,
    revokeTempUnlock,
    handleExpiryAlarm,
  };
}

export type BlocklistEngine = ReturnType<typeof createBlocklistEngine>;
