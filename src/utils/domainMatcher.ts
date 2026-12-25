import type {
  AdultContentConfig,
  CustomBlockEntry,
  DomainExceptionEntry,
  ScheduledDomainRule,
  TempSiteUnlock,
  ThreatProtectionConfig,
  WhitelistOnlyModeConfig,
} from '../types/index.ts';
import { matchAdultContentUrl } from './adultContentFilter.ts';
import {
  analyzeUrlThreat,
  type ThreatCategory,
  type ThreatRuleId,
  type ThreatSeverity,
} from './threatCatalog.ts';

const FORBIDDEN_SCHEMES = [
  'chrome:',
  'chrome-extension:',
  'moz-extension:',
  'edge:',
  'about:',
  'javascript:',
  'data:',
  'file:',
  'view-source:',
  'blob:',
];

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export type NormalizeDomainResult =
  | { ok: true; domain: string; pathPrefix?: string }
  | { ok: false; error: string };

export type ValidateRedirectUrlResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

export type CustomBlockEvaluation =
  | {
      blocked: false;
      exemptedBy?: DomainExceptionEntry;
      tempUnlock?: TempSiteUnlock;
    }
  | {
      blocked: true;
      reason: 'threat';
      threatCategory: ThreatCategory;
      threatSeverity: ThreatSeverity;
      threatRule: ThreatRuleId;
      threatLabel: string;
      domain: string;
      effectiveRedirectUrl: null;
    }
  | {
      blocked: true;
      reason: 'adult_content';
      matchType: 'domain' | 'tld' | 'keyword';
      domain: string;
      effectiveRedirectUrl: string | null;
    }
  | {
      blocked: true;
      reason: 'blocklist';
      entry: CustomBlockEntry;
      domain: string;
      effectiveRedirectUrl: string | null;
    }
  | {
      blocked: true;
      reason: 'scheduled_block';
      entry: ScheduledDomainRule;
      scheduleName?: string;
      domain: string;
      effectiveRedirectUrl: string | null;
    }
  | {
      blocked: true;
      reason: 'whitelist_only';
      scheduleName?: string;
      domain: string;
      effectiveRedirectUrl: string | null;
    };

export function normalizePathPrefix(rawPath: string): string | undefined {
  const cleaned = rawPath.split(/[?#]/)[0]?.trim() ?? '';
  if (!cleaned || cleaned === '/') return undefined;
  const withSlash = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  if (withSlash.startsWith('//')) return undefined;
  const trimmed = withSlash.replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed.toLowerCase() : undefined;
}

/**
 * Normalizes a user-supplied domain, wildcard (`*.example.com`), `www.`
 * variant, or full `http(s)` URL into a canonical lowercase domain and
 * optional path prefix.
 */
export function normalizeDomainInput(raw: string): NormalizeDomainResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a domain or URL (e.g. espn.com).' };
  }

  const lower = trimmed.toLowerCase();
  for (const scheme of FORBIDDEN_SCHEMES) {
    if (lower.startsWith(scheme)) {
      return {
        ok: false,
        error: `Unsupported URL scheme "${scheme}". Use a web domain or http(s) URL.`,
      };
    }
  }

  if (lower.startsWith('//')) {
    return {
      ok: false,
      error: 'Protocol-relative URLs are not allowed. Enter a domain like espn.com.',
    };
  }

  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      error: 'Domain must not contain spaces.',
    };
  }

  const hasHttpScheme = /^https?:\/\//i.test(trimmed);
  let hostname = '';
  let pathPrefix: string | undefined;

  if (hasHttpScheme) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, error: 'Invalid URL format.' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// and https:// URLs are supported.' };
    }
    hostname = parsed.hostname.toLowerCase();
    pathPrefix = normalizePathPrefix(parsed.pathname);
  } else {
    const withoutWildcard = trimmed.replace(/^\*\./, '');
    const slashIndex = withoutWildcard.indexOf('/');
    const queryIndex = withoutWildcard.indexOf('?');
    const hashIndex = withoutWildcard.indexOf('#');
    const indices = [slashIndex, queryIndex, hashIndex].filter((i) => i >= 0);
    const splitAt = indices.length > 0 ? Math.min(...indices) : -1;

    if (splitAt >= 0) {
      hostname = withoutWildcard.slice(0, splitAt).toLowerCase();
      const remainder = withoutWildcard.slice(splitAt);
      if (remainder.startsWith('/')) {
        pathPrefix = normalizePathPrefix(remainder);
      }
    } else {
      hostname = withoutWildcard.toLowerCase();
    }

    // Strip optional port suffix when bare host:port was entered
    hostname = hostname.replace(/:\d+$/, '');
  }

  hostname = hostname.replace(/\.+$/, '').replace(/^www\./, '');

  if (!HOSTNAME_PATTERN.test(hostname)) {
    return {
      ok: false,
      error: `"${trimmed}" is not a valid domain (example: espn.com or news.ycombinator.com).`,
    };
  }

  return pathPrefix
    ? { ok: true, domain: hostname, pathPrefix }
    : { ok: true, domain: hostname };
}

/**
 * Validates an arbitrary external redirect destination. Accepts only
 * well-formed `http://` or `https://` URLs.
 */
export function validateExternalRedirectUrl(
  raw: string,
): ValidateRedirectUrlResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter an http:// or https:// redirect URL.' };
  }

  if (trimmed.startsWith('//')) {
    return {
      ok: false,
      error: 'Protocol-relative redirect URLs are not allowed. Use https://...',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Redirect URL must be a valid URL starting with https:// or http://.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Redirect URL must start with https:// or http://.',
    };
  }

  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    return {
      ok: false,
      error: 'Redirect URL must include a valid domain name.',
    };
  }

  return { ok: true, url: parsed.href };
}

/**
 * Extracts a lowercase hostname (stripping leading `www.`) from an `http:` or
 * `https:` URL. Returns `null` for non-web or invalid URLs.
 */
export function extractRegistrableHost(
  urlStr: string | null | undefined,
): string | null {
  if (!urlStr) return null;
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
  return host.length > 0 ? host : null;
}

/**
 * Checks whether an `http:`/`https:` URL matches a domain rule.
 */
export function matchesDomainRule(
  urlStr: string,
  rule: {
    domain: string;
    matchSubdomains: boolean;
    pathPrefix?: string;
  },
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
  const ruleDomain = rule.domain.trim().toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
  if (!host || !ruleDomain) return false;

  const hostMatches = rule.matchSubdomains
    ? host === ruleDomain || host.endsWith(`.${ruleDomain}`)
    : host === ruleDomain;

  if (!hostMatches) return false;

  if (rule.pathPrefix) {
    const normalizedPrefix = normalizePathPrefix(rule.pathPrefix);
    if (normalizedPrefix) {
      const pathname = parsed.pathname.toLowerCase().replace(/\/+$/, '') || '/';
      if (
        pathname !== normalizedPrefix &&
        !pathname.startsWith(`${normalizedPrefix}/`)
      ) {
        return false;
      }
    }
  }

  return true;
}

function ruleSpecificityScore(entry: {
  domain: string;
  matchSubdomains: boolean;
  pathPrefix?: string;
}): number {
  let score = 0;
  if (entry.pathPrefix) {
    score += 1000 + entry.pathPrefix.length;
  }
  if (!entry.matchSubdomains) {
    score += 100;
  }
  score += entry.domain.length;
  return score;
}

function findMatchingBlockEntry(
  urlStr: string,
  blocklist: readonly CustomBlockEntry[],
): CustomBlockEntry | undefined {
  const matches = blocklist.filter(
    (entry) => entry.enabled && matchesDomainRule(urlStr, entry),
  );
  if (matches.length === 0) return undefined;
  matches.sort((a, b) => ruleSpecificityScore(b) - ruleSpecificityScore(a));
  return matches[0];
}

function findMatchingScheduledEntry(
  urlStr: string,
  rules: readonly ScheduledDomainRule[] | undefined,
): ScheduledDomainRule | undefined {
  if (!rules || rules.length === 0) return undefined;
  const matches = rules.filter((entry) => matchesDomainRule(urlStr, entry));
  if (matches.length === 0) return undefined;
  matches.sort((a, b) => ruleSpecificityScore(b) - ruleSpecificityScore(a));
  return matches[0];
}

/**
 * Returns the first active (non-expired) temporary unlock matching `urlStr`.
 */
export function isHostTemporarilyUnlocked(
  urlStr: string,
  tempUnlocks: readonly TempSiteUnlock[] | undefined,
  nowMs: number = Date.now(),
): TempSiteUnlock | undefined {
  if (!tempUnlocks || tempUnlocks.length === 0) return undefined;
  return tempUnlocks.find(
    (entry) =>
      entry.expiresAt > nowMs &&
      matchesDomainRule(urlStr, {
        domain: entry.domain,
        matchSubdomains: true,
        pathPrefix: entry.pathPrefix,
      }),
  );
}

/**
 * Returns `true` for `http:`/`https:` loopback URLs (`localhost`, `127.0.0.1`,
 * `[::1]`, or `::1`).
 */
export function isLocalhostUrl(urlStr: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const hostname = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '::1'
  );
}

/**
 * Evaluates whether a URL is blocked by the custom blocklist, an active Focus
 * Schedule's browser-wide rules, or Whitelist-Only Mode after applying enabled
 * domain exceptions, active temporary site unlocks, localhost allowances, and
 * redirect loop protection.
 */
export function evaluateCustomBlockForUrl(
  urlStr: string,
  blocklist: readonly CustomBlockEntry[],
  exceptions: readonly DomainExceptionEntry[],
  isPaused: boolean = false,
  tempUnlocks?: readonly TempSiteUnlock[],
  nowMs: number = Date.now(),
  whitelistOnlyMode?: WhitelistOnlyModeConfig,
  scheduledBlock?: {
    scheduleName?: string;
    blockedDomains?: readonly ScheduledDomainRule[];
    enableWhitelistOnly?: boolean;
  },
  adultContent?: AdultContentConfig,
  threatProtection?: ThreatProtectionConfig,
): CustomBlockEvaluation {
  if (isPaused) {
    return { blocked: false };
  }

  const host = extractRegistrableHost(urlStr);
  if (!host) {
    return { blocked: false };
  }

  const tempUnlock = isHostTemporarilyUnlocked(urlStr, tempUnlocks, nowMs);
  if (tempUnlock) {
    return { blocked: false, tempUnlock };
  }

  const threatMatch = threatProtection?.enabled
    ? analyzeUrlThreat(urlStr, threatProtection)
    : null;
  const adultMatch = matchAdultContentUrl(urlStr, adultContent);
  const exemptedBy = exceptions.find(
    (entry) => entry.enabled && matchesDomainRule(urlStr, entry),
  );
  if (
    exemptedBy &&
    !(
      threatMatch &&
      threatProtection?.enabled &&
      !threatProtection.allowExceptions
    ) &&
    !(adultMatch.matched && adultContent?.enabled && !adultContent.allowExceptions)
  ) {
    return { blocked: false, exemptedBy };
  }

  const effectiveWhitelistOnly =
    whitelistOnlyMode?.enabled === true ||
    scheduledBlock?.enableWhitelistOnly === true;
  const effectiveAllowLocalhost = whitelistOnlyMode?.allowLocalhost ?? true;

  const isRedirectTargetBlocked = (targetUrl: string): boolean => {
    const targetThreat = threatProtection?.enabled
      ? analyzeUrlThreat(targetUrl, threatProtection)
      : null;
    const targetAdultBlocked = matchAdultContentUrl(targetUrl, adultContent).matched;
    const targetTempUnlocked =
      isHostTemporarilyUnlocked(targetUrl, tempUnlocks, nowMs) !== undefined;
    const targetExempted = exceptions.some(
      (entry) => entry.enabled && matchesDomainRule(targetUrl, entry),
    );
    if (
      targetThreat &&
      !targetTempUnlocked &&
      !(targetExempted && threatProtection?.allowExceptions !== false)
    ) {
      return true;
    }
    if (
      targetAdultBlocked &&
      !targetTempUnlocked &&
      !(targetExempted && adultContent?.allowExceptions !== false)
    ) {
      return true;
    }
    if (targetExempted || targetTempUnlocked) return false;

    const targetBlockedByList =
      findMatchingBlockEntry(targetUrl, blocklist) !== undefined ||
      findMatchingScheduledEntry(targetUrl, scheduledBlock?.blockedDomains) !==
        undefined;
    if (targetBlockedByList) return true;

    if (effectiveWhitelistOnly) {
      const allowedLocalhost =
        effectiveAllowLocalhost && isLocalhostUrl(targetUrl);
      let allowedWlRedirect = false;
      if (whitelistOnlyMode?.redirectUrl) {
        const wlValidated = validateExternalRedirectUrl(
          whitelistOnlyMode.redirectUrl,
        );
        if (wlValidated.ok) {
          const targetHost = extractRegistrableHost(targetUrl);
          const wlHost = extractRegistrableHost(wlValidated.url);
          allowedWlRedirect = Boolean(
            targetHost && wlHost && targetHost === wlHost,
          );
        }
      }
      return !allowedLocalhost && !allowedWlRedirect;
    }

    return false;
  };

  if (threatMatch) {
    return {
      blocked: true,
      reason: 'threat',
      threatCategory: threatMatch.category,
      threatSeverity: threatMatch.severity,
      threatRule: threatMatch.rule,
      threatLabel: threatMatch.label,
      domain: threatMatch.domain,
      effectiveRedirectUrl: null,
    };
  }

  if (adultMatch.matched) {
    let effectiveRedirectUrl: string | null = null;
    if (adultContent?.redirectUrl) {
      const validated = validateExternalRedirectUrl(adultContent.redirectUrl);
      if (validated.ok && !isRedirectTargetBlocked(validated.url)) {
        effectiveRedirectUrl = validated.url;
      }
    }

    return {
      blocked: true,
      reason: 'adult_content',
      matchType: adultMatch.matchType,
      domain: host,
      effectiveRedirectUrl,
    };
  }

  const matched = findMatchingBlockEntry(urlStr, blocklist);
  if (matched) {
    let effectiveRedirectUrl: string | null = null;
    if (matched.redirectUrl) {
      const validated = validateExternalRedirectUrl(matched.redirectUrl);
      if (validated.ok && !isRedirectTargetBlocked(validated.url)) {
        effectiveRedirectUrl = validated.url;
      }
    }

    return {
      blocked: true,
      reason: 'blocklist',
      entry: matched,
      domain: matched.domain,
      effectiveRedirectUrl,
    };
  }

  const matchedScheduled = findMatchingScheduledEntry(
    urlStr,
    scheduledBlock?.blockedDomains,
  );
  if (matchedScheduled) {
    let effectiveRedirectUrl: string | null = null;
    if (matchedScheduled.redirectUrl) {
      const validated = validateExternalRedirectUrl(
        matchedScheduled.redirectUrl,
      );
      if (validated.ok && !isRedirectTargetBlocked(validated.url)) {
        effectiveRedirectUrl = validated.url;
      }
    }

    return {
      blocked: true,
      reason: 'scheduled_block',
      entry: matchedScheduled,
      ...(scheduledBlock?.scheduleName
        ? { scheduleName: scheduledBlock.scheduleName }
        : {}),
      domain: matchedScheduled.domain,
      effectiveRedirectUrl,
    };
  }

  if (effectiveWhitelistOnly) {
    if (effectiveAllowLocalhost && isLocalhostUrl(urlStr)) {
      return { blocked: false };
    }

    let effectiveRedirectUrl: string | null = null;
    if (whitelistOnlyMode?.redirectUrl) {
      const validated = validateExternalRedirectUrl(
        whitelistOnlyMode.redirectUrl,
      );
      if (validated.ok) {
        const redirectHost = extractRegistrableHost(validated.url);
        if (redirectHost && host === redirectHost) {
          return { blocked: false };
        }
        const targetExempted = exceptions.some(
          (entry) => entry.enabled && matchesDomainRule(validated.url, entry),
        );
        const targetAdultBlocked =
          matchAdultContentUrl(validated.url, adultContent).matched &&
          !(targetExempted && adultContent?.allowExceptions !== false);
        const targetBlocked =
          targetAdultBlocked ||
          (!targetExempted &&
            (findMatchingBlockEntry(validated.url, blocklist) !== undefined ||
              findMatchingScheduledEntry(
                validated.url,
                scheduledBlock?.blockedDomains,
              ) !== undefined));
        if (!targetBlocked) {
          effectiveRedirectUrl = validated.url;
        }
      }
    }

    const fromSchedule =
      whitelistOnlyMode?.enabled !== true &&
      scheduledBlock?.enableWhitelistOnly === true &&
      Boolean(scheduledBlock.scheduleName);

    return {
      blocked: true,
      reason: 'whitelist_only',
      ...(fromSchedule && scheduledBlock?.scheduleName
        ? { scheduleName: scheduledBlock.scheduleName }
        : {}),
      domain: host,
      effectiveRedirectUrl,
    };
  }

  return { blocked: false };
}
