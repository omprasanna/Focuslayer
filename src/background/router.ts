import { browser, type Browser } from 'wxt/browser';
import {
  broadcastEvent,
  registerRequestHandlers,
  sendEventToTab,
  type RequestHandler,
} from '../messaging/bus.ts';
import {
  BUILT_IN_PROFILE_IDS,
  createDefaultAdultContentConfig,
  createDefaultEmailMonitorConfig,
  createDefaultIncognitoBlockingConfig,
  createDefaultPiiMonitorConfig,
  createDefaultPomodoroConfig,
  createDefaultSiteAccessConfig,
  createDefaultSyncConfig,
  createDefaultTamperProtectionConfig,
  createDefaultThreatProtectionConfig,
  createDefaultTrackingMonitorConfig,
  createDefaultWhitelistOnlyModeConfig,
  getLocalDateKey,
} from '../storage/defaults.ts';
import type { StorageAreaLike, StorageStore } from '../storage/store.ts';
import type {
  ApiResponse,
  ChallengeMethod,
  ContextProfile,
  CustomBlockEntry,
  DomainExceptionEntry,
  EffectiveState,
  GlobalSettings,
  PlatformId,
  RequestType,
  ScheduledDomainRule,
  TempSiteUnlock,
} from '../types/index.ts';
import type { AnalyticsEngine } from './analytics.ts';
import type { BlocklistEngine } from './blocklistEngine.ts';
import { createPomodoroEngine, type PomodoroEngine } from './pomodoro.ts';
import type { PiiMonitor } from './piiMonitor.ts';
import { createSyncEngine, type SyncEngine } from './syncEngine.ts';
import type { ThreatMonitor } from './threatMonitor.ts';
import type { TrackerMonitor } from './trackerMonitor.ts';
import { sha256Hex } from '../utils/crypto.ts';
import {
  extractRegistrableHost,
  normalizeDomainInput,
  normalizePathPrefix,
  validateExternalRedirectUrl,
} from '../utils/domainMatcher.ts';
import { findOverlappingSchedule } from '../utils/scheduleOverlap.ts';
import { createSerialQueue } from '../utils/serialQueue.ts';
import { resolveWebmailProvider } from '../utils/emailSecurity.ts';
import {
  computePiiLeakFingerprint,
  isPrivateOrLoopbackHost,
  maskIdentityValue,
  normalizeIdentityValue,
} from '../utils/piiSecurity.ts';
import { whitelistIdentifiersMatch } from '../utils/whitelistKeys.ts';

export { sha256Hex };
import {
  BG_FRICTION_STATE_KEY,
  BG_POMODORO_STATE_KEY,
  BG_SITE_UNLOCKS_KEY,
  PLATFORM_URL_PATTERNS,
  resolvePlatformFromUrl,
} from './constants.ts';
import type { FocusScheduler } from './scheduler.ts';
import type { TimeTracker } from './timeTracker.ts';

export const FRICTION_UNLOCK_WINDOW_MS = 10 * 60 * 1000;
export const CHALLENGE_GRACE_MS = 5 * 60 * 1000;
export const PHRASE_LENGTH = 40;
export const MIN_FRICTION_PHRASE_LENGTH = PHRASE_LENGTH;
export const PIN_MAX_FAILURES = 5;
export const PIN_LOCKOUT_MS = 60 * 1000;
export const PIN_RECOVERY_SECONDS = 60;
export const PHRASE_ALPHABET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export const PRIVILEGED_REQUEST_TYPES: ReadonlySet<RequestType> = new Set([
  'SET_MODE',
  'SET_PAUSED',
  'TOGGLE_WHITELIST',
  'ACTIVATE_PROFILE',
  'UPDATE_RULE',
  'UPSERT_PROFILE',
  'DELETE_PROFILE',
  'UPSERT_SCHEDULE',
  'DELETE_SCHEDULE',
  'UPDATE_SITE_LIMIT',
  'SAVE_KEYWORDS',
  'SAVE_WHITELIST',
  'SAVE_ZAPPED_ELEMENTS',
  'SAVE_BLOCKLIST',
  'TOGGLE_QUICK_BLOCK_DOMAIN',
  'SAVE_DOMAIN_EXCEPTIONS',
  'TOGGLE_QUICK_DOMAIN_EXCEPTION',
  'TEST_ZAPPED_SELECTOR',
  'UPDATE_INTENTIONALITY',
  'UPDATE_BLOCKED_PAGE_APPEARANCE',
  'UPDATE_SITE_ACCESS',
  'UPDATE_WHITELIST_ONLY_MODE',
  'UPDATE_ADULT_CONTENT_CONFIG',
  'GET_INCOGNITO_STATUS',
  'UPDATE_INCOGNITO_BLOCKING_CONFIG',
  'UPDATE_TAMPER_PROTECTION_CONFIG',
  'CLEAR_TAMPER_LOG',
  'OPEN_EXTENSION_SETTINGS',
  'UPDATE_POMODORO_CONFIG',
  'POMODORO_CONTROL',
  'SET_WEB_USAGE_TRACKING',
  'UPDATE_TRACKING_MONITOR_CONFIG',
  'GET_TAB_TRACKER_SNAPSHOT',
  'CLEAR_TRACKER_LOG',
  'UPDATE_THREAT_PROTECTION_CONFIG',
  'GET_TAB_THREAT_SNAPSHOT',
  'DISMISS_THREAT_ALERTS',
  'CLEAR_THREAT_LOG',
  'ALLOW_THREAT_DOMAIN_EXCEPTION',
  'UPDATE_EMAIL_MONITOR_CONFIG',
  'DISMISS_EMAIL_ALERTS',
  'CLEAR_EMAIL_ALERT_LOG',
  'TRUST_EMAIL_SENDER_DOMAIN',
  'UPDATE_PII_MONITOR_CONFIG',
  'ADD_MONITORED_IDENTITY',
  'REMOVE_MONITORED_IDENTITY',
  'DISMISS_PII_ALERTS',
  'CLEAR_PII_LEAK_LOG',
  'TRUST_PII_DOMAIN',
  'DISMISS_ALL_SECURITY_ALERTS',
  'REVOKE_SITE_UNLOCK',
  'RESET_ALL_SETTINGS',
  'CLEAR_ANALYTICS',
  'UPDATE_FRICTION_LOCK',
  'LOCK_FRICTION_NOW',
  'START_PIN_RECOVERY',
  'COMPLETE_PIN_RECOVERY',
  'START_FRICTION_CHALLENGE',
  'VERIFY_FRICTION_UNLOCK',
  'START_ZAPPER_MODE',
  'EXPORT_CONFIG',
  'IMPORT_CONFIG',
  'GET_SYNC_STATUS',
  'UPDATE_SYNC_CONFIG',
  'SYNC_PUSH_NOW',
  'SYNC_PULL_NOW',
  'SYNC_CLEAR_REMOTE',
]);

interface FrictionChallenge {
  id: string;
  method: ChallengeMethod;
  phrase: string | null;
  readyAt: number;
  expiresAt: number;
}

interface PinRecoveryChallenge {
  id: string;
  readyAt: number;
  expiresAt: number;
}

interface FrictionRuntimeState {
  challenge: FrictionChallenge | null;
  pinRecovery: PinRecoveryChallenge | null;
  pinFailures: number;
  pinLockedUntil: number | null;
}

const DEFAULT_FRICTION_STATE: FrictionRuntimeState = {
  challenge: null,
  pinRecovery: null,
  pinFailures: 0,
  pinLockedUntil: null,
};

export interface BackgroundRouterDeps {
  store: StorageStore;
  analytics: AnalyticsEngine;
  scheduler: FocusScheduler;
  timeTracker: TimeTracker;
  blocklistEngine?: BlocklistEngine;
  pomodoro?: PomodoroEngine;
  trackerMonitor?: TrackerMonitor;
  threatMonitor?: ThreatMonitor;
  piiMonitor?: PiiMonitor;
  syncEngine?: SyncEngine;
  storageArea?: StorageAreaLike;
  now?: () => Date;
  broadcastState?: (effectiveState: EffectiveState) => Promise<void>;
}

/**
 * Returns whether the given runtime message sender is permitted to invoke a
 * request endpoint. Privileged mutations and friction endpoints permit the
 * popup/background (`sender.tab === undefined`) and extension page tabs
 * (`sender.url` under `browser.runtime.getURL('')`), while rejecting content
 * scripts (`sender.tab !== undefined` with web URLs or missing `sender.url`).
 */
export function isAllowedSender(
  type: RequestType,
  sender: Browser.runtime.MessageSender,
): boolean {
  if (!PRIVILEGED_REQUEST_TYPES.has(type)) return true;
  if (sender.tab === undefined) return true;

  let extensionOriginPrefix = '';
  try {
    const rawPrefix = browser.runtime.getURL('/');
    extensionOriginPrefix = rawPrefix.endsWith('/')
      ? rawPrefix
      : `${rawPrefix}/`;
  } catch {
    extensionOriginPrefix = '';
  }

  return (
    extensionOriginPrefix.length > 0 &&
    typeof sender.url === 'string' &&
    sender.url.startsWith(extensionOriginPrefix)
  );
}

/**
 * Generates an unbiased random challenge phrase from `PHRASE_ALPHABET` using
 * rejection sampling over `crypto.getRandomValues`.
 */
export function generateFrictionPhrase(length: number = PHRASE_LENGTH): string {
  const alphabetLen = PHRASE_ALPHABET.length;
  const limit = 256 - (256 % alphabetLen);
  const buffer = new Uint8Array(Math.max(16, length * 2));
  let result = '';

  while (result.length < length) {
    crypto.getRandomValues(buffer);
    for (let i = 0; i < buffer.length && result.length < length; i += 1) {
      const byte = buffer[i]!;
      if (byte < limit) {
        result += PHRASE_ALPHABET[byte % alphabetLen]!;
      }
    }
  }

  return result;
}

/**
 * Checks whether updating an existing ContextProfile loosens any active
 * restriction (mode change, disabling a visual modifier, or disabling a rule).
 */
export function isProfileLoosening(
  existing: ContextProfile,
  incoming: ContextProfile,
): boolean {
  if (existing.baseMode !== incoming.baseMode) {
    return true;
  }

  const modifierKeys: ReadonlyArray<keyof ContextProfile['visualModifiers']> = [
    'stopAutoplay',
    'blurThumbnails',
    'grayscaleMode',
  ];
  for (const key of modifierKeys) {
    if (
      existing.visualModifiers[key] === true &&
      incoming.visualModifiers[key] !== true
    ) {
      return true;
    }
  }

  for (const platform of Object.keys(existing.rules) as PlatformId[]) {
    const existingRules = existing.rules[platform];
    if (!existingRules) continue;
    const incomingRules = incoming.rules[platform];
    for (const [ruleKey, enabled] of Object.entries(existingRules)) {
      if (enabled === true && incomingRules?.[ruleKey] !== true) {
        return true;
      }
    }
  }

  for (const [platform, redirectPath] of Object.entries(existing.defaultRedirects) as Array<[PlatformId, string | undefined]>) {
    if (redirectPath && incoming.defaultRedirects[platform] !== redirectPath) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether updating CustomBlockEntry[] weakens any active restriction
 * (removing/disabling an enabled block, narrowing subdomains, adding/tightening
 * a pathPrefix, or changing domain/redirectUrl of an enabled rule).
 */
export function isBlocklistLoosening(
  existing: readonly CustomBlockEntry[],
  incoming: readonly CustomBlockEntry[],
): boolean {
  const nextById = new Map(incoming.map((entry) => [entry.id, entry]));
  for (const prev of existing) {
    if (!prev.enabled) continue;
    const next = nextById.get(prev.id);
    if (!next || !next.enabled) return true;
    if (next.domain !== prev.domain) return true;
    if (prev.matchSubdomains && !next.matchSubdomains) return true;
    const prevPath = prev.pathPrefix ?? '';
    const nextPath = next.pathPrefix ?? '';
    if (!prevPath && nextPath) return true;
    if (prevPath && nextPath && nextPath !== prevPath) return true;
    if ((prev.redirectUrl ?? null) !== (next.redirectUrl ?? null)) return true;
  }
  return false;
}

/**
 * Checks whether updating DomainExceptionEntry[] adds or widens any allowlist
 * override that could bypass an active website block.
 */
export function isDomainExceptionsLoosening(
  existing: readonly DomainExceptionEntry[],
  incoming: readonly DomainExceptionEntry[],
): boolean {
  const prevById = new Map(existing.map((entry) => [entry.id, entry]));
  for (const next of incoming) {
    if (!next.enabled) continue;
    const prev = prevById.get(next.id);
    if (!prev || !prev.enabled) return true;
    if (next.domain !== prev.domain) return true;
    if (!prev.matchSubdomains && next.matchSubdomains) return true;
    const prevPath = prev.pathPrefix ?? '';
    const nextPath = next.pathPrefix ?? '';
    if (prevPath && !nextPath) return true;
    if (prevPath && nextPath && nextPath !== prevPath) return true;
  }
  return false;
}

function parseFrictionState(raw: unknown): FrictionRuntimeState {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_FRICTION_STATE };
  }
  const obj = raw as Record<string, unknown>;
  const rawChallenge = obj['challenge'];
  let challenge: FrictionChallenge | null = null;

  if (typeof rawChallenge === 'object' && rawChallenge !== null) {
    const ch = rawChallenge as Record<string, unknown>;
    const method =
      ch['method'] === 'COOLDOWN' || ch['method'] === 'PHRASE'
        ? ch['method']
        : null;
    if (
      typeof ch['id'] === 'string' &&
      method !== null &&
      (ch['phrase'] === null || typeof ch['phrase'] === 'string') &&
      typeof ch['readyAt'] === 'number' &&
      Number.isFinite(ch['readyAt']) &&
      typeof ch['expiresAt'] === 'number' &&
      Number.isFinite(ch['expiresAt'])
    ) {
      challenge = {
        id: ch['id'],
        method,
        phrase: ch['phrase'],
        readyAt: ch['readyAt'],
        expiresAt: ch['expiresAt'],
      };
    }
  }

  let pinRecovery: PinRecoveryChallenge | null = null;
  const rawRecovery = obj['pinRecovery'];
  if (typeof rawRecovery === 'object' && rawRecovery !== null) {
    const rec = rawRecovery as Record<string, unknown>;
    if (
      typeof rec['id'] === 'string' &&
      typeof rec['readyAt'] === 'number' &&
      Number.isFinite(rec['readyAt']) &&
      typeof rec['expiresAt'] === 'number' &&
      Number.isFinite(rec['expiresAt'])
    ) {
      pinRecovery = {
        id: rec['id'],
        readyAt: rec['readyAt'],
        expiresAt: rec['expiresAt'],
      };
    }
  }

  const pinFailures =
    typeof obj['pinFailures'] === 'number' &&
    Number.isFinite(obj['pinFailures']) &&
    obj['pinFailures'] >= 0
      ? Math.floor(obj['pinFailures'])
      : 0;
  const pinLockedUntil =
    typeof obj['pinLockedUntil'] === 'number' &&
    Number.isFinite(obj['pinLockedUntil'])
      ? obj['pinLockedUntil']
      : null;

  return { challenge, pinRecovery, pinFailures, pinLockedUntil };
}

function isSettingsLocked(settings: GlobalSettings, nowMs: number): boolean {
  const { pinHash, cooldownSeconds, phraseLockEnabled, unlockedUntil } =
    settings.frictionLock;
  const hasLock =
    pinHash !== null || cooldownSeconds > 0 || phraseLockEnabled;
  if (!hasLock) return false;
  if (unlockedUntil !== null && unlockedUntil > nowMs) return false;
  return true;
}

/**
 * Registers handlers for all 30 internal request endpoints (the 13 endpoints
 * in `docs/schema_and_api.md` §2.2 plus the 17 popup/options/friction/rules/
 * analytics endpoints), enforcing Friction Locks, sender restrictions, and
 * broadcasting `STATE_UPDATED` to all matching open tabs on mutations.
 */
export function registerBackgroundMessageRouter(
  deps: BackgroundRouterDeps,
): () => void {
  const storageArea = deps.storageArea ?? browser.storage.local;
  const now = deps.now ?? (() => new Date());
  const frictionExclusive = createSerialQueue();
  const broadcastState =
    deps.broadcastState ??
    (async (effectiveState: EffectiveState) => {
      await broadcastEvent('STATE_UPDATED', { effectiveState });
    });

  async function readFrictionState(): Promise<FrictionRuntimeState> {
    const raw = await storageArea.get(BG_FRICTION_STATE_KEY);
    return parseFrictionState(raw[BG_FRICTION_STATE_KEY]);
  }

  async function writeFrictionState(state: FrictionRuntimeState): Promise<void> {
    await storageArea.set({ [BG_FRICTION_STATE_KEY]: state });
  }

  async function publishCurrentState(): Promise<EffectiveState> {
    const effectiveState = await deps.store.getEffectiveState({ now: now() });
    await broadcastState(effectiveState);
    return effectiveState;
  }

  function guard<T extends RequestType>(
    type: T,
    handler: RequestHandler<T>,
  ): RequestHandler<T> {
    return (payload, sender) => {
      if (!isAllowedSender(type, sender)) {
        return {
          ok: false,
          error: 'FORBIDDEN_SENDER',
          message: `Request '${type}' cannot be invoked from a content script.`,
        } as ApiResponse<never>;
      }
      return handler(payload, sender);
    };
  }

  return registerRequestHandlers({
    GET_EFFECTIVE_STATE: async () => {
      const effectiveState = await deps.store.getEffectiveState({ now: now() });
      return { ok: true, data: effectiveState };
    },

    SET_MODE: guard('SET_MODE', async ({ mode }) => {
      const current = await deps.store.getSettings();
      if (
        current.activeMode !== mode &&
        isSettingsLocked(current, now().getTime())
      ) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before changing mode.',
        };
      }

      const updated = await deps.store.setMode(mode);
      await publishCurrentState();
      return { ok: true, data: updated };
    }),

    SET_PAUSED: guard('SET_PAUSED', async ({ paused }) => {
      if (paused) {
        const current = await deps.store.getSettings();
        if (isSettingsLocked(current, now().getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message: 'Unlock Friction Lock before pausing FocusLayer.',
          };
        }
      }

      const updated = await deps.store.setPaused(paused);
      await deps.trackerMonitor?.refreshConfig();
      await deps.threatMonitor?.refreshConfig();
      await deps.piiMonitor?.refreshConfig();
      await deps.blocklistEngine?.syncRules();
      await publishCurrentState();
      return { ok: true, data: updated };
    }),

    TOGGLE_WHITELIST: guard(
      'TOGGLE_WHITELIST',
      async ({ platform, identifier, label, exemptRules }) => {
        const [settings, existing] = await Promise.all([
          deps.store.getSettings(),
          deps.store.getWhitelist(),
        ]);
        const alreadyWhitelisted = existing.some(
          (entry) =>
            entry.platform === platform &&
            whitelistIdentifiersMatch(entry.identifier, identifier),
        );

        if (!alreadyWhitelisted && isSettingsLocked(settings, now().getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before whitelisting a channel or account.',
          };
        }

        const result = await deps.store.toggleWhitelistEntry({
          platform,
          identifier,
          label,
          ...(exemptRules !== undefined ? { exemptRules } : {}),
        });
        await publishCurrentState();
        return { ok: true, data: result };
      },
    ),

    ACTIVATE_PROFILE: guard('ACTIVATE_PROFILE', async ({ profileId }) => {
      const current = await deps.store.getSettings();
      if (
        current.activeProfileId !== profileId &&
        isSettingsLocked(current, now().getTime())
      ) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before switching profiles.',
        };
      }

      const result = await deps.store.activateProfile(profileId);
      if (!result.ok) return result;
      await publishCurrentState();
      return result;
    }),

    UPDATE_RULE: guard(
      'UPDATE_RULE',
      async ({ profileId, platform, ruleKey, enabled }) => {
        if (!enabled) {
          const current = await deps.store.getSettings();
          if (isSettingsLocked(current, now().getTime())) {
            return {
              ok: false,
              error: 'LOCKED_BY_FRICTION',
              message: 'Unlock Friction Lock before disabling a filter rule.',
            };
          }
        }

        const result = await deps.store.updateRule(
          profileId,
          platform,
          ruleKey,
          enabled,
        );
        if (!result.ok) return result;
        await publishCurrentState();
        return result;
      },
    ),

    UPSERT_PROFILE: guard('UPSERT_PROFILE', async ({ profile }) => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      if (isSettingsLocked(settings, currentTime.getTime())) {
        const existing = await deps.store.getProfile(profile.id);
        if (existing && isProfileLoosening(existing, profile)) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message: 'Unlock Friction Lock before loosening a profile.',
          };
        }
      }

      const saved = await deps.store.upsertProfile(profile);
      await publishCurrentState();
      return { ok: true, data: saved };
    }),

    UPSERT_SCHEDULE: guard('UPSERT_SCHEDULE', async ({ schedule }) => {
      const currentTime = now();
      const [settings, existingSchedules] = await Promise.all([
        deps.store.getSettings(),
        deps.store.getSchedules(),
      ]);

      // Normalize & validate optional browser-wide blockedDomains
      let normalizedBlockedDomains: ScheduledDomainRule[] | undefined;
      if (schedule.blockedDomains !== undefined) {
        const deduped: ScheduledDomainRule[] = [];
        const seenKeys = new Set<string>();
        for (const item of schedule.blockedDomains) {
          const domainResult = normalizeDomainInput(item.domain);
          if (!domainResult.ok) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: domainResult.error,
            };
          }
          const normalizedPath = item.pathPrefix
            ? normalizePathPrefix(item.pathPrefix)
            : domainResult.pathPrefix;
          let redirectUrl: string | null = null;
          if (item.redirectUrl) {
            const redirectResult = validateExternalRedirectUrl(item.redirectUrl);
            if (!redirectResult.ok) {
              return {
                ok: false,
                error: 'INVALID_PAYLOAD',
                message: redirectResult.error,
              };
            }
            redirectUrl = redirectResult.url;
          }
          const dedupeKey = `${domainResult.domain}|${normalizedPath ?? ''}`;
          if (seenKeys.has(dedupeKey)) continue;
          seenKeys.add(dedupeKey);
          deduped.push({
            domain: domainResult.domain,
            ...(normalizedPath ? { pathPrefix: normalizedPath } : {}),
            matchSubdomains: item.matchSubdomains,
            ...(redirectUrl !== null ? { redirectUrl } : {}),
          });
        }
        normalizedBlockedDomains = deduped;
      }

      const normalizedSchedule = {
        ...schedule,
        ...(normalizedBlockedDomains !== undefined
          ? { blockedDomains: normalizedBlockedDomains }
          : {}),
        enableWhitelistOnly: schedule.enableWhitelistOnly === true,
      };

      const areBlockedDomainsEqual = (
        a: readonly ScheduledDomainRule[] | undefined,
        b: readonly ScheduledDomainRule[] | undefined,
      ): boolean => {
        const listA = a ?? [];
        const listB = b ?? [];
        if (listA.length !== listB.length) return false;
        return listA.every((itemA, idx) => {
          const itemB = listB[idx];
          if (!itemB) return false;
          return (
            itemA.domain === itemB.domain &&
            (itemA.pathPrefix ?? '') === (itemB.pathPrefix ?? '') &&
            itemA.matchSubdomains === itemB.matchSubdomains &&
            (itemA.redirectUrl ?? null) === (itemB.redirectUrl ?? null)
          );
        });
      };

      const existing = existingSchedules.find(
        (s) => s.id === normalizedSchedule.id,
      );
      if (existing && isSettingsLocked(settings, currentTime.getTime())) {
        const sameDays =
          existing.daysOfWeek.length === normalizedSchedule.daysOfWeek.length &&
          existing.daysOfWeek.every((d) =>
            normalizedSchedule.daysOfWeek.includes(d),
          );
        const sameBrowserWide =
          (existing.enableWhitelistOnly === true) ===
            (normalizedSchedule.enableWhitelistOnly === true) &&
          areBlockedDomainsEqual(
            existing.blockedDomains,
            normalizedSchedule.blockedDomains,
          );
        const isPureEnable =
          !existing.enabled &&
          normalizedSchedule.enabled &&
          existing.name === normalizedSchedule.name &&
          existing.profileId === normalizedSchedule.profileId &&
          existing.startTime === normalizedSchedule.startTime &&
          existing.endTime === normalizedSchedule.endTime &&
          sameDays &&
          sameBrowserWide;
        if (!isPureEnable) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before modifying an existing schedule.',
          };
        }
      }

      const targetProfile = await deps.store.getProfile(
        normalizedSchedule.profileId,
      );
      if (!targetProfile) {
        return {
          ok: false,
          error: 'PROFILE_NOT_FOUND',
          message: `Profile '${normalizedSchedule.profileId}' was not found.`,
        };
      }

      if (
        normalizedSchedule.enabled &&
        isSettingsLocked(settings, currentTime.getTime())
      ) {
        const activeProfile = await deps.store.getProfile(
          settings.activeProfileId ?? BUILT_IN_PROFILE_IDS.DEFAULT,
        );
        if (activeProfile && isProfileLoosening(activeProfile, targetProfile)) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before scheduling a profile that loosens active protections.',
          };
        }
      }

      const conflict = findOverlappingSchedule(
        normalizedSchedule,
        existingSchedules,
      );
      if (conflict) {
        return {
          ok: false,
          error: 'INVALID_PAYLOAD',
          message: `Schedule overlaps with "${conflict.name}" (${conflict.startTime}–${conflict.endTime}).`,
        };
      }

      const updatedSchedules =
        await deps.store.upsertSchedule(normalizedSchedule);
      await deps.scheduler.evaluateSchedules(currentTime);
      await deps.blocklistEngine?.syncRules();
      await publishCurrentState();
      return { ok: true, data: updatedSchedules };
    }),

    DELETE_SCHEDULE: guard('DELETE_SCHEDULE', async ({ scheduleId }) => {
      const currentTime = now();
      const [settings, existingSchedules] = await Promise.all([
        deps.store.getSettings(),
        deps.store.getSchedules(),
      ]);
      const existing = existingSchedules.find((s) => s.id === scheduleId);
      if (
        existing &&
        existing.enabled &&
        isSettingsLocked(settings, currentTime.getTime())
      ) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before deleting an active schedule.',
        };
      }

      const updatedSchedules = await deps.store.deleteSchedule(scheduleId);
      await deps.scheduler.evaluateSchedules(currentTime);
      await deps.blocklistEngine?.syncRules();
      await publishCurrentState();
      return { ok: true, data: updatedSchedules };
    }),

    UPDATE_SITE_LIMIT: guard(
      'UPDATE_SITE_LIMIT',
      async ({ platform, dailyLimitMinutes, enabled }) => {
        const currentTime = now();
        const [settings, limits] = await Promise.all([
          deps.store.getSettings(),
          deps.store.resetStaleDailyLimits(currentTime),
        ]);
        const existing = limits[platform];

        const isLoosening =
          (existing.enabled && !enabled) ||
          (existing.enabled &&
            enabled &&
            dailyLimitMinutes > existing.dailyLimitMinutes);

        if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message: 'Unlock Friction Lock before loosening a daily site limit.',
          };
        }

        const updated = await deps.store.updateSiteLimit(
          platform,
          dailyLimitMinutes,
          enabled,
          currentTime,
        );
        if (
          updated.enabled &&
          updated.usedSecondsToday >= updated.dailyLimitMinutes * 60
        ) {
          await deps.timeTracker.checkAndEnforceLimitForPlatform(
            platform,
            currentTime,
          );
        }
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    SAVE_ZAPPED_ELEMENT: async ({ platform, hostname, cssSelector, label }) => {
      const entry = await deps.store.addZappedElement({
        platform,
        hostname,
        cssSelector,
        label,
      });
      await publishCurrentState();
      return { ok: true, data: entry };
    },

    RECORD_ANALYTICS_BATCH: async ({ events }) => {
      await deps.analytics.recordBatch(events, now());
      return { ok: true, data: undefined };
    },

    UPDATE_FRICTION_LOCK: guard(
      'UPDATE_FRICTION_LOCK',
      frictionExclusive(
        async ({ pinHash, cooldownSeconds, phraseLockEnabled }) => {
          const currentTime = now();
          const nowMs = currentTime.getTime();
          const settings = await deps.store.getSettings();
          const prev = settings.frictionLock;
          const nextPinHash =
            pinHash !== undefined ? (pinHash ? pinHash.toLowerCase() : null) : prev.pinHash;
          const nextCooldownSeconds =
            cooldownSeconds !== undefined ? cooldownSeconds : prev.cooldownSeconds;
          const nextPhraseLockEnabled =
            phraseLockEnabled !== undefined
              ? phraseLockEnabled
              : prev.phraseLockEnabled;

          const pinRemoved = prev.pinHash !== null && nextPinHash === null;
          const pinChanged =
            prev.pinHash !== null &&
            nextPinHash !== null &&
            prev.pinHash.toLowerCase() !== nextPinHash.toLowerCase();
          const cooldownLowered = nextCooldownSeconds < prev.cooldownSeconds;
          const phraseDisabled =
            prev.phraseLockEnabled && !nextPhraseLockEnabled;
          const isLoosening =
            pinRemoved || pinChanged || cooldownLowered || phraseDisabled;

          if (isLoosening && isSettingsLocked(settings, nowMs)) {
            return {
              ok: false,
              error: 'LOCKED_BY_FRICTION',
              message:
                'Unlock Friction Lock before modifying or disabling active locks.',
            };
          }

          const hadLock =
            prev.pinHash !== null ||
            prev.cooldownSeconds > 0 ||
            prev.phraseLockEnabled;
          const hasNextLock =
            nextPinHash !== null ||
            nextCooldownSeconds > 0 ||
            nextPhraseLockEnabled;

          const nextUnlockedUntil =
            !hasNextLock || !hadLock ? null : prev.unlockedUntil;

          const pinUpdated =
            pinHash !== undefined &&
            (prev.pinHash?.toLowerCase() ?? null) !== nextPinHash;
          const challengeConfigChanged =
            nextCooldownSeconds !== prev.cooldownSeconds ||
            nextPhraseLockEnabled !== prev.phraseLockEnabled;

          if (pinUpdated || challengeConfigChanged) {
            const frictionState = await readFrictionState();
            await writeFrictionState({
              ...frictionState,
              ...(pinUpdated
                ? {
                    pinFailures: 0,
                    pinLockedUntil: null,
                    pinRecovery: null,
                  }
                : {}),
              challenge: null,
            });
          }

          const updated = await deps.store.saveSettings({
            ...settings,
            frictionLock: {
              pinHash: nextPinHash,
              cooldownSeconds: nextCooldownSeconds,
              phraseLockEnabled: nextPhraseLockEnabled,
              unlockedUntil: nextUnlockedUntil,
            },
            updatedAt: currentTime.toISOString(),
          });
          await publishCurrentState();
          return { ok: true, data: updated };
        },
      ),
    ),

    LOCK_FRICTION_NOW: guard(
      'LOCK_FRICTION_NOW',
      frictionExclusive(async () => {
        const currentTime = now();
        const [settings, frictionState] = await Promise.all([
          deps.store.getSettings(),
          readFrictionState(),
        ]);

        await writeFrictionState({
          ...frictionState,
          challenge: null,
          pinRecovery: null,
        });

        const updated = await deps.store.saveSettings({
          ...settings,
          frictionLock: {
            ...settings.frictionLock,
            unlockedUntil: null,
          },
          updatedAt: currentTime.toISOString(),
        });
        await publishCurrentState();
        return { ok: true, data: updated };
      }),
    ),

    START_PIN_RECOVERY: guard(
      'START_PIN_RECOVERY',
      frictionExclusive(async () => {
        const currentTime = now();
        const nowMs = currentTime.getTime();
        const [settings, frictionState] = await Promise.all([
          deps.store.getSettings(),
          readFrictionState(),
        ]);

        if (settings.frictionLock.pinHash === null) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: 'No PIN is currently configured.',
          };
        }

        const readyAt = nowMs + PIN_RECOVERY_SECONDS * 1000;
        const pinRecovery: PinRecoveryChallenge = {
          id: crypto.randomUUID(),
          readyAt,
          expiresAt: readyAt + CHALLENGE_GRACE_MS,
        };

        await writeFrictionState({
          ...frictionState,
          pinRecovery,
        });

        return {
          ok: true,
          data: {
            challengeId: pinRecovery.id,
            readyAt: pinRecovery.readyAt,
            expiresAt: pinRecovery.expiresAt,
          },
        };
      }),
    ),

    COMPLETE_PIN_RECOVERY: guard(
      'COMPLETE_PIN_RECOVERY',
      frictionExclusive(async ({ challengeId }) => {
        const currentTime = now();
        const nowMs = currentTime.getTime();
        const [settings, frictionState] = await Promise.all([
          deps.store.getSettings(),
          readFrictionState(),
        ]);

        const recovery = frictionState.pinRecovery;
        if (
          !recovery ||
          recovery.id !== challengeId ||
          nowMs > recovery.expiresAt
        ) {
          if (recovery && nowMs > recovery.expiresAt) {
            await writeFrictionState({ ...frictionState, pinRecovery: null });
          }
          return {
            ok: false,
            error: 'CHALLENGE_INVALID',
            message:
              'PIN recovery timer is missing, invalid, or expired. Start a new 60s recovery.',
          };
        }

        if (nowMs < recovery.readyAt) {
          const remainingSec = Math.ceil((recovery.readyAt - nowMs) / 1000);
          return {
            ok: false,
            error: 'CHALLENGE_PENDING',
            message: `PIN recovery in progress. Wait ${remainingSec}s more.`,
          };
        }

        await writeFrictionState({
          challenge: null,
          pinRecovery: null,
          pinFailures: 0,
          pinLockedUntil: null,
        });

        const unlockedUntil = nowMs + FRICTION_UNLOCK_WINDOW_MS;
        const updated = await deps.store.saveSettings({
          ...settings,
          frictionLock: {
            ...settings.frictionLock,
            pinHash: null,
            unlockedUntil,
          },
          updatedAt: currentTime.toISOString(),
        });
        await publishCurrentState();
        return { ok: true, data: { unlockedUntil, settings: updated } };
      }),
    ),

    CLEAR_ANALYTICS: guard('CLEAR_ANALYTICS', async () => {
      const settings = await deps.store.getSettings();
      const includeTamperLog = !isSettingsLocked(settings, now().getTime());
      await deps.store.clearAnalytics({ includeTamperLog });
      deps.trackerMonitor?.clearLiveState();
      deps.threatMonitor?.clearLiveState();
      deps.piiMonitor?.clearLiveState();
      await publishCurrentState();
      return { ok: true, data: undefined };
    }),

    START_FRICTION_CHALLENGE: guard(
      'START_FRICTION_CHALLENGE',
      frictionExclusive(async ({ method }) => {
        const currentTime = now();
        const nowMs = currentTime.getTime();
        const [settings, frictionState] = await Promise.all([
          deps.store.getSettings(),
          readFrictionState(),
        ]);
        const { cooldownSeconds, phraseLockEnabled } = settings.frictionLock;

        let readyAt = nowMs;
        let phrase: string | null = null;

        if (method === 'COOLDOWN') {
          if (cooldownSeconds <= 0) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: 'Cool-down unlock is not enabled.',
            };
          }
          readyAt = nowMs + cooldownSeconds * 1000;
        } else {
          if (!phraseLockEnabled) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: 'Friction phrase lock is not enabled.',
            };
          }
          phrase = generateFrictionPhrase(PHRASE_LENGTH);
        }

        const challenge: FrictionChallenge = {
          id: crypto.randomUUID(),
          method,
          phrase,
          readyAt,
          expiresAt: readyAt + CHALLENGE_GRACE_MS,
        };

        await writeFrictionState({
          ...frictionState,
          challenge,
        });

        return {
          ok: true,
          data: {
            challengeId: challenge.id,
            method: challenge.method,
            phrase: challenge.phrase,
            readyAt: challenge.readyAt,
            expiresAt: challenge.expiresAt,
          },
        };
      }),
    ),

    VERIFY_FRICTION_UNLOCK: guard(
      'VERIFY_FRICTION_UNLOCK',
      frictionExclusive(async ({ method, value, challengeId }) => {
        const currentTime = now();
        const nowMs = currentTime.getTime();
        const [settings, frictionState] = await Promise.all([
          deps.store.getSettings(),
          readFrictionState(),
        ]);
        const { pinHash, cooldownSeconds, phraseLockEnabled } =
          settings.frictionLock;

        let nextFrictionState: FrictionRuntimeState = { ...frictionState };

        if (method === 'PIN') {
          if (!pinHash) {
            return {
              ok: false,
              error: 'INVALID_PIN',
              message: 'No PIN is currently configured.',
            };
          }

          if (
            frictionState.pinLockedUntil !== null &&
            frictionState.pinLockedUntil > nowMs
          ) {
            const remainingSec = Math.ceil(
              (frictionState.pinLockedUntil - nowMs) / 1000,
            );
            return {
              ok: false,
              error: 'RATE_LIMITED',
              message: `Too many failed PIN attempts. Try again in ${remainingSec}s.`,
            };
          }

          const computed = await sha256Hex(value ?? '');
          if (computed.toLowerCase() !== pinHash.toLowerCase()) {
            const failures = frictionState.pinFailures + 1;
            if (failures >= PIN_MAX_FAILURES) {
              nextFrictionState = {
                ...frictionState,
                pinFailures: 0,
                pinLockedUntil: nowMs + PIN_LOCKOUT_MS,
              };
            } else {
              nextFrictionState = {
                ...frictionState,
                pinFailures: failures,
                pinLockedUntil: null,
              };
            }
            await writeFrictionState(nextFrictionState);
            return {
              ok: false,
              error: 'INVALID_PIN',
              message: 'Incorrect PIN.',
            };
          }

          nextFrictionState.pinFailures = 0;
          nextFrictionState.pinLockedUntil = null;
        } else if (method === 'COOLDOWN') {
          if (cooldownSeconds <= 0) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: 'Cool-down unlock is not enabled.',
            };
          }

          const challenge = frictionState.challenge;
          if (
            !challenge ||
            challenge.method !== 'COOLDOWN' ||
            !challengeId ||
            challenge.id !== challengeId ||
            nowMs > challenge.expiresAt
          ) {
            if (challenge && nowMs > challenge.expiresAt) {
              await writeFrictionState({ ...frictionState, challenge: null });
            }
            return {
              ok: false,
              error: 'CHALLENGE_INVALID',
              message:
                'Cool-down challenge is missing, invalid, or expired. Start a new challenge.',
            };
          }

          if (nowMs < challenge.readyAt) {
            const remainingSec = Math.ceil((challenge.readyAt - nowMs) / 1000);
            return {
              ok: false,
              error: 'CHALLENGE_PENDING',
              message: `Cool-down in progress. Try again in ${remainingSec}s.`,
            };
          }
        } else if (method === 'PHRASE') {
          if (!phraseLockEnabled) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: 'Friction phrase lock is not enabled.',
            };
          }

          const challenge = frictionState.challenge;
          if (
            !challenge ||
            challenge.method !== 'PHRASE' ||
            !challengeId ||
            challenge.id !== challengeId ||
            challenge.phrase === null ||
            nowMs > challenge.expiresAt
          ) {
            if (challenge && nowMs > challenge.expiresAt) {
              await writeFrictionState({ ...frictionState, challenge: null });
            }
            return {
              ok: false,
              error: 'CHALLENGE_INVALID',
              message:
                'Phrase challenge is missing, invalid, or expired. Start a new challenge.',
            };
          }

          if (value !== challenge.phrase) {
            await writeFrictionState({ ...frictionState, challenge: null });
            return {
              ok: false,
              error: 'CHALLENGE_INVALID',
              message: 'Friction phrase did not match. Start a new challenge.',
            };
          }
        }

        nextFrictionState.challenge = null;
        await writeFrictionState(nextFrictionState);

        const unlockedUntil = nowMs + FRICTION_UNLOCK_WINDOW_MS;
        await deps.store.saveSettings({
          ...settings,
          frictionLock: {
            ...settings.frictionLock,
            unlockedUntil,
          },
          updatedAt: currentTime.toISOString(),
        });
        await publishCurrentState();
        return { ok: true, data: { unlockedUntil } };
      }),
    ),

    START_ZAPPER_MODE: guard('START_ZAPPER_MODE', async ({ tabId }) => {
      let tabUrl: string | undefined;
      try {
        const tab = await browser.tabs.get(tabId);
        tabUrl = tab?.url;
      } catch {
        return {
          ok: false,
          error: 'UNSUPPORTED_TAB',
          message: `Tab '${tabId}' could not be found.`,
        };
      }

      if (!tabUrl || !/^https?:\/\//i.test(tabUrl)) {
        return {
          ok: false,
          error: 'UNSUPPORTED_TAB',
          message: 'Element Zapper only works on http:// and https:// web pages.',
        };
      }

      const sent = await sendEventToTab(tabId, 'TOGGLE_ZAPPER_OVERLAY', {
        active: true,
      });
      if (!sent) {
        return {
          ok: false,
          error: 'UNSUPPORTED_TAB',
          message: 'Content script is not active on this tab.',
        };
      }

      return { ok: true, data: undefined };
    }),

    OPEN_OPTIONS_PAGE: async ({ hash }) => {
      const base = browser.runtime.getURL('/options.html');
      const url = hash ? `${base}#${hash}` : base;
      try {
        await browser.tabs.create({ url });
      } catch {
        await browser.runtime.openOptionsPage();
      }
      return { ok: true, data: undefined };
    },

    EXPORT_CONFIG: guard('EXPORT_CONFIG', async () => {
      const exported = await deps.store.exportConfig({ now: now() });
      return { ok: true, data: exported };
    }),

    IMPORT_CONFIG: guard('IMPORT_CONFIG', async ({ payload }) => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      if (isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before importing configuration.',
        };
      }

      const result = await deps.store.importConfig(payload, currentTime);
      if (!result.ok) {
        return {
          ok: false,
          error: result.error,
          message: result.message,
        };
      }

      await deps.scheduler.evaluateSchedules(currentTime);
      await deps.analytics.scheduleMidnightAlarm(currentTime);
      await deps.trackerMonitor?.refreshConfig();
      await deps.threatMonitor?.refreshConfig();
      await deps.piiMonitor?.refreshConfig();
      await deps.blocklistEngine?.syncRules();
      await publishCurrentState();
      return { ok: true, data: result.data };
    }),

    GET_SYNC_STATUS: guard('GET_SYNC_STATUS', async () => {
      const engine =
        deps.syncEngine ?? createSyncEngine({ store: deps.store, now });
      return { ok: true, data: await engine.getStatus() };
    }),

    UPDATE_SYNC_CONFIG: guard('UPDATE_SYNC_CONFIG', async (payload) => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      const prev = settings.syncConfig ?? createDefaultSyncConfig();
      const next = {
        enabled: payload.enabled ?? prev.enabled,
        autoSync: payload.autoSync ?? prev.autoSync,
        deviceLabel: payload.deviceLabel?.trim() || prev.deviceLabel,
        lastSyncedAt: prev.lastSyncedAt,
        lastSyncDirection: prev.lastSyncDirection,
        lastSyncedChecksum: prev.lastSyncedChecksum ?? null,
        lastContentHash: prev.lastContentHash ?? null,
      };
      const prevAutoActive = prev.enabled && prev.autoSync;
      const nextAutoActive = next.enabled && next.autoSync;
      if (
        ((!prevAutoActive && nextAutoActive) ||
          (!prev.autoSync && next.autoSync)) &&
        isSettingsLocked(settings, currentTime.getTime())
      ) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message:
            'Unlock Friction Lock before enabling automatic cross-device sync.',
        };
      }
      const updated = await deps.store.saveSettings({
        ...settings,
        syncConfig: next,
        updatedAt: currentTime.toISOString(),
      });
      await publishCurrentState();
      return { ok: true, data: updated };
    }),

    SYNC_PUSH_NOW: guard('SYNC_PUSH_NOW', async () => {
      const engine =
        deps.syncEngine ?? createSyncEngine({ store: deps.store, now });
      const res = await engine.pushNow(now());
      if (!res.ok) {
        return { ok: false, error: 'STORAGE_ERROR', message: res.message };
      }
      await publishCurrentState();
      return {
        ok: true,
        data: {
          meta: res.meta,
          bytesUsed: res.bytesUsed,
          chunkCount: res.chunkCount,
        },
      };
    }),

    SYNC_PULL_NOW: guard('SYNC_PULL_NOW', async () => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      if (isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message:
            'Unlock Friction Lock before pulling and overwriting local settings from browser sync.',
        };
      }
      const engine =
        deps.syncEngine ?? createSyncEngine({ store: deps.store, now });
      const res = await engine.pullNow(currentTime, {
        runOnAppliedRemote: false,
      });
      if (!res.ok) {
        return { ok: false, error: 'STORAGE_ERROR', message: res.message };
      }
      await deps.scheduler.evaluateSchedules(currentTime);
      await deps.analytics.scheduleMidnightAlarm(currentTime);
      await deps.trackerMonitor?.refreshConfig();
      await deps.threatMonitor?.refreshConfig();
      await deps.piiMonitor?.refreshConfig();
      await deps.blocklistEngine?.syncRules();
      await publishCurrentState();
      return {
        ok: true,
        data: { meta: res.meta, importedAt: res.importedAt },
      };
    }),

    SYNC_CLEAR_REMOTE: guard('SYNC_CLEAR_REMOTE', async () => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      if (isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message:
            'Unlock Friction Lock before clearing your cloud backup from browser sync.',
        };
      }
      const engine =
        deps.syncEngine ?? createSyncEngine({ store: deps.store, now });
      await engine.clearRemote();
      await publishCurrentState();
      return { ok: true, data: undefined };
    }),

    DELETE_PROFILE: guard('DELETE_PROFILE', async ({ profileId }) => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      if (isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before deleting a profile.',
        };
      }

      const result = await deps.store.deleteProfile(profileId);
      if (!result.ok) return result;
      await deps.scheduler.evaluateSchedules(currentTime);
      await publishCurrentState();
      return result;
    }),

    SAVE_KEYWORDS: guard('SAVE_KEYWORDS', async ({ keywords }) => {
      const currentTime = now();
      const [settings, existing] = await Promise.all([
        deps.store.getSettings(),
        deps.store.getKeywords(),
      ]);
      const isKeywordScopeNarrowed = (
        prevPlatforms: readonly string[],
        nextPlatforms: readonly string[],
      ): boolean => {
        if (nextPlatforms[0] === 'ALL') return false;
        if (prevPlatforms[0] === 'ALL') return true;
        return prevPlatforms.some((p) => !nextPlatforms.includes(p));
      };
      const nextById = new Map(keywords.map((k) => [k.id, k]));
      const isLoosening = existing.some((prev) => {
        if (!prev.enabled) return false;
        const next = nextById.get(prev.id);
        return (
          !next ||
          !next.enabled ||
          next.pattern !== prev.pattern ||
          next.isRegex !== prev.isRegex ||
          isKeywordScopeNarrowed(prev.platforms, next.platforms)
        );
      });
      if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before disabling or removing keyword filters.',
        };
      }

      const saved = await deps.store.saveKeywords(keywords);
      await publishCurrentState();
      return { ok: true, data: saved };
    }),

    SAVE_WHITELIST: guard('SAVE_WHITELIST', async ({ entries }) => {
      const currentTime = now();
      const [settings, existing] = await Promise.all([
        deps.store.getSettings(),
        deps.store.getWhitelist(),
      ]);
      const isLoosening = entries.some((next) => {
        const prev = existing.find(
          (entry) =>
            entry.platform === next.platform &&
            whitelistIdentifiersMatch(entry.identifier, next.identifier),
        );
        if (!prev) return true;
        const prevRules = new Set(prev.exemptRules);
        return next.exemptRules.some((rule) => !prevRules.has(rule));
      });
      if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before adding whitelist entries or exemptions.',
        };
      }

      const saved = await deps.store.saveWhitelist(entries);
      await publishCurrentState();
      return { ok: true, data: saved };
    }),

    SAVE_ZAPPED_ELEMENTS: guard('SAVE_ZAPPED_ELEMENTS', async ({ entries }) => {
      const currentTime = now();
      const [settings, existing] = await Promise.all([
        deps.store.getSettings(),
        deps.store.getZappedElements(),
      ]);
      const nextById = new Map(entries.map((entry) => [entry.id, entry]));
      const isLoosening = existing.some((prev) => {
        if (!prev.enabled) return false;
        const next = nextById.get(prev.id);
        return (
          !next ||
          !next.enabled ||
          next.cssSelector !== prev.cssSelector ||
          next.platform !== prev.platform ||
          next.hostname !== prev.hostname
        );
      });
      if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before disabling or deleting zapped elements.',
        };
      }

      const saved = await deps.store.saveZappedElements(entries);
      await publishCurrentState();
      return { ok: true, data: saved };
    }),

    SAVE_BLOCKLIST: guard('SAVE_BLOCKLIST', async ({ entries }) => {
      const currentTime = now();
      const [settings, existing] = await Promise.all([
        deps.store.getSettings(),
        deps.store.getBlocklist(),
      ]);

      const normalized: CustomBlockEntry[] = [];
      const seenIds = new Set<string>();
      for (const entry of entries) {
        if (seenIds.has(entry.id)) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: 'Duplicate rule id in payload.',
          };
        }
        seenIds.add(entry.id);
        const domainResult = normalizeDomainInput(entry.domain);
        if (!domainResult.ok) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: domainResult.error,
          };
        }
        let redirectUrl: string | null = null;
        if (entry.redirectUrl) {
          const redirectResult = validateExternalRedirectUrl(entry.redirectUrl);
          if (!redirectResult.ok) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: redirectResult.error,
            };
          }
          redirectUrl = redirectResult.url;
        }
        const normalizedPath = entry.pathPrefix
          ? normalizePathPrefix(entry.pathPrefix)
          : domainResult.pathPrefix;
        const { pathPrefix: _ignoredPath, ...rest } = entry;
        normalized.push({
          ...rest,
          domain: domainResult.domain,
          ...(normalizedPath ? { pathPrefix: normalizedPath } : {}),
          redirectUrl,
        });
      }

      if (
        isBlocklistLoosening(existing, normalized) &&
        isSettingsLocked(settings, currentTime.getTime())
      ) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message:
            'Unlock Friction Lock before removing, disabling, or weakening blocked websites.',
        };
      }

      const saved = await deps.store.saveBlocklist(normalized);
      await deps.blocklistEngine?.syncRules();
      await publishCurrentState();
      return { ok: true, data: saved };
    }),

    TOGGLE_QUICK_BLOCK_DOMAIN: guard(
      'TOGGLE_QUICK_BLOCK_DOMAIN',
      async ({ domain, blocked, pathPrefix, redirectUrl, label }) => {
        const currentTime = now();
        const domainResult = normalizeDomainInput(domain);
        if (!domainResult.ok) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: domainResult.error,
          };
        }
        const resolvedPath = pathPrefix
          ? normalizePathPrefix(pathPrefix)
          : domainResult.pathPrefix;

        let validatedRedirect: string | null = null;
        if (redirectUrl) {
          const redirectResult = validateExternalRedirectUrl(redirectUrl);
          if (!redirectResult.ok) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: redirectResult.error,
            };
          }
          validatedRedirect = redirectResult.url;
        }

        const [settings, existing] = await Promise.all([
          deps.store.getSettings(),
          deps.store.getBlocklist(),
        ]);

        if (!blocked) {
          const hasMatchingEnabled = existing.some(
            (entry) =>
              entry.enabled &&
              entry.domain === domainResult.domain &&
              (entry.pathPrefix ?? undefined) === (resolvedPath ?? undefined),
          );
          if (
            hasMatchingEnabled &&
            isSettingsLocked(settings, currentTime.getTime())
          ) {
            return {
              ok: false,
              error: 'LOCKED_BY_FRICTION',
              message: 'Unlock Friction Lock before unblocking this website.',
            };
          }

          const next = existing.filter(
            (entry) =>
              !(
                entry.domain === domainResult.domain &&
                (entry.pathPrefix ?? undefined) === (resolvedPath ?? undefined)
              ),
          );
          const saved = await deps.store.saveBlocklist(next);
          await deps.blocklistEngine?.syncRules();
          await publishCurrentState();
          return { ok: true, data: { blocked: false, entries: saved } };
        }

        const existingIndex = existing.findIndex(
          (entry) =>
            entry.domain === domainResult.domain &&
            (entry.pathPrefix ?? undefined) === (resolvedPath ?? undefined),
        );
        let next: CustomBlockEntry[];
        if (existingIndex >= 0) {
          const prev = existing[existingIndex]!;
          if (
            prev.enabled &&
            redirectUrl !== undefined &&
            (prev.redirectUrl ?? null) !== validatedRedirect &&
            isSettingsLocked(settings, currentTime.getTime())
          ) {
            return {
              ok: false,
              error: 'LOCKED_BY_FRICTION',
              message:
                'Unlock Friction Lock before changing the redirect URL of an active block.',
            };
          }
          next = existing.map((entry, idx) =>
            idx === existingIndex
              ? {
                  ...prev,
                  enabled: true,
                  redirectUrl:
                    redirectUrl !== undefined
                      ? validatedRedirect
                      : prev.redirectUrl,
                  label: label ?? prev.label,
                }
              : entry,
          );
        } else {
          const added: CustomBlockEntry = {
            id: crypto.randomUUID(),
            domain: domainResult.domain,
            ...(resolvedPath ? { pathPrefix: resolvedPath } : {}),
            matchSubdomains: true,
            redirectUrl: validatedRedirect,
            ...(label?.trim() ? { label: label.trim() } : {}),
            enabled: true,
            createdAt: currentTime.toISOString(),
          };
          next = [...existing, added];
        }

        const saved = await deps.store.saveBlocklist(next);
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: { blocked: true, entries: saved } };
      },
    ),

    SAVE_DOMAIN_EXCEPTIONS: guard(
      'SAVE_DOMAIN_EXCEPTIONS',
      async ({ entries }) => {
        const currentTime = now();
        const [settings, existing] = await Promise.all([
          deps.store.getSettings(),
          deps.store.getDomainExceptions(),
        ]);

        const normalized: DomainExceptionEntry[] = [];
        const seenIds = new Set<string>();
        for (const entry of entries) {
          if (seenIds.has(entry.id)) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: 'Duplicate rule id in payload.',
            };
          }
          seenIds.add(entry.id);
          const domainResult = normalizeDomainInput(entry.domain);
          if (!domainResult.ok) {
            return {
              ok: false,
              error: 'INVALID_PAYLOAD',
              message: domainResult.error,
            };
          }
          const normalizedPath = entry.pathPrefix
            ? normalizePathPrefix(entry.pathPrefix)
            : domainResult.pathPrefix;
          const { pathPrefix: _ignoredPath, ...rest } = entry;
          normalized.push({
            ...rest,
            domain: domainResult.domain,
            ...(normalizedPath ? { pathPrefix: normalizedPath } : {}),
          });
        }

        if (
          isDomainExceptionsLoosening(existing, normalized) &&
          isSettingsLocked(settings, currentTime.getTime())
        ) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before adding or widening website exceptions.',
          };
        }

        const saved = await deps.store.saveDomainExceptions(normalized);
        await deps.threatMonitor?.refreshConfig();
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: saved };
      },
    ),

    TOGGLE_QUICK_DOMAIN_EXCEPTION: guard(
      'TOGGLE_QUICK_DOMAIN_EXCEPTION',
      async ({ domain, exempted, pathPrefix, label }) => {
        const currentTime = now();
        const domainResult = normalizeDomainInput(domain);
        if (!domainResult.ok) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: domainResult.error,
          };
        }
        const resolvedPath = pathPrefix
          ? normalizePathPrefix(pathPrefix)
          : domainResult.pathPrefix;

        const [settings, existing] = await Promise.all([
          deps.store.getSettings(),
          deps.store.getDomainExceptions(),
        ]);

        if (exempted) {
          if (isSettingsLocked(settings, currentTime.getTime())) {
            return {
              ok: false,
              error: 'LOCKED_BY_FRICTION',
              message: 'Unlock Friction Lock before adding website exceptions.',
            };
          }

          const existingIndex = existing.findIndex(
            (entry) =>
              entry.domain === domainResult.domain &&
              (entry.pathPrefix ?? undefined) === (resolvedPath ?? undefined),
          );
          let next: DomainExceptionEntry[];
          if (existingIndex >= 0) {
            const prev = existing[existingIndex]!;
            next = existing.map((entry, idx) =>
              idx === existingIndex
                ? { ...prev, enabled: true, label: label ?? prev.label }
                : entry,
            );
          } else {
            next = [
              ...existing,
              {
                id: crypto.randomUUID(),
                domain: domainResult.domain,
                ...(resolvedPath ? { pathPrefix: resolvedPath } : {}),
                matchSubdomains: true,
                ...(label?.trim() ? { label: label.trim() } : {}),
                enabled: true,
                createdAt: currentTime.toISOString(),
              },
            ];
          }

          const saved = await deps.store.saveDomainExceptions(next);
          await deps.threatMonitor?.refreshConfig();
          await deps.blocklistEngine?.syncRules();
          await publishCurrentState();
          return { ok: true, data: { exempted: true, entries: saved } };
        }

        const next = existing.filter(
          (entry) =>
            !(
              entry.domain === domainResult.domain &&
              (entry.pathPrefix ?? undefined) === (resolvedPath ?? undefined)
            ),
        );
        const saved = await deps.store.saveDomainExceptions(next);
        await deps.threatMonitor?.refreshConfig();
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: { exempted: false, entries: saved } };
      },
    ),

    TEST_ZAPPED_SELECTOR: guard(
      'TEST_ZAPPED_SELECTOR',
      async ({ platform, hostname, cssSelector }) => {
        const bareTarget = hostname.trim().toLowerCase().replace(/^www\./, '');
        let tabs: Browser.tabs.Tab[] = [];
        try {
          tabs = await browser.tabs.query({
            url:
              platform === 'web'
                ? ['http://*/*', 'https://*/*']
                : [...PLATFORM_URL_PATTERNS[platform]],
          });
        } catch {
          tabs = [];
        }

        const matchingTabs = tabs.filter((tab) => {
          if (typeof tab.id !== 'number' || !tab.url) return false;
          try {
            const tabHost = new URL(tab.url).hostname
              .trim()
              .toLowerCase()
              .replace(/^www\./, '');
            return (
              tabHost === bareTarget || tabHost.endsWith(`.${bareTarget}`)
            );
          } catch {
            return false;
          }
        });

        let matchedCount = 0;
        let openTabsCount = 0;
        for (const tab of matchingTabs) {
          try {
            const response = (await browser.tabs.sendMessage(tab.id!, {
              kind: 'FL_HIGHLIGHT_SELECTOR',
              cssSelector,
            })) as
              | { valid?: boolean; matchedCount?: number; error?: string }
              | undefined;
            if (!response) continue;
            openTabsCount += 1;
            if (response.valid === false) {
              return {
                ok: true,
                data: {
                  valid: false,
                  openTabsCount,
                  matchedCount: 0,
                  error: response.error ?? 'Invalid CSS selector syntax.',
                },
              };
            }
            matchedCount += response.matchedCount ?? 0;
          } catch {
            // Tab has no active content script listener; skip cleanly.
          }
        }

        return {
          ok: true,
          data: { valid: true, openTabsCount, matchedCount },
        };
      },
    ),

    UPDATE_INTENTIONALITY: guard(
      'UPDATE_INTENTIONALITY',
      async ({ intentionality }) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev = settings.intentionality;
        const removedPlatform = prev.platforms.some(
          (pid) => !intentionality.platforms.includes(pid),
        );
        const isLoosening =
          (prev.enabled && !intentionality.enabled) ||
          intentionality.delaySeconds < prev.delaySeconds ||
          removedPlatform;

        if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message: 'Unlock Friction Lock before loosening Intentionality Prompt settings.',
          };
        }

        const updated = await deps.store.saveSettings({
          ...settings,
          intentionality,
          updatedAt: currentTime.toISOString(),
        });
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    UPDATE_BLOCKED_PAGE_APPEARANCE: guard(
      'UPDATE_BLOCKED_PAGE_APPEARANCE',
      async ({ appearance }) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const updated = await deps.store.saveSettings({
          ...settings,
          blockedPageAppearance: appearance,
          updatedAt: currentTime.toISOString(),
        });
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    UPDATE_SITE_ACCESS: guard('UPDATE_SITE_ACCESS', async (payload) => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      const prev = settings.siteAccess ?? createDefaultSiteAccessConfig();
      const nextAllowed = payload.allowedDurations
        ? [...new Set(payload.allowedDurations)].sort((a, b) => a - b)
        : prev.allowedDurations;
      const next = {
        enabled: payload.enabled ?? prev.enabled,
        passwordHash:
          payload.passwordHash !== undefined
            ? payload.passwordHash
            : prev.passwordHash,
        useFrictionPinFallback:
          payload.useFrictionPinFallback ?? prev.useFrictionPinFallback,
        defaultUnlockMinutes:
          payload.defaultUnlockMinutes ?? prev.defaultUnlockMinutes,
        allowedDurations: nextAllowed,
      };

      const prevMaxDuration = Math.max(...prev.allowedDurations, prev.defaultUnlockMinutes);
      const nextMaxDuration = Math.max(...next.allowedDurations, next.defaultUnlockMinutes);
      const isLoosening =
        (!prev.enabled && next.enabled) ||
        (!prev.useFrictionPinFallback && next.useFrictionPinFallback) ||
        next.defaultUnlockMinutes > prev.defaultUnlockMinutes ||
        nextMaxDuration > prevMaxDuration ||
        next.passwordHash !== prev.passwordHash;

      if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message:
            'Unlock Friction Lock before enabling or loosening Password-Protected Website Access.',
        };
      }

      const updated = await deps.store.saveSettings({
        ...settings,
        siteAccess: next,
        updatedAt: currentTime.toISOString(),
      });
      await publishCurrentState();
      return { ok: true, data: updated };
    }),

    UPDATE_WHITELIST_ONLY_MODE: guard(
      'UPDATE_WHITELIST_ONLY_MODE',
      async (payload) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev =
          settings.whitelistOnlyMode ?? createDefaultWhitelistOnlyModeConfig();

        let nextRedirectUrl: string | null = prev.redirectUrl;
        if (payload.redirectUrl !== undefined) {
          if (
            payload.redirectUrl === null ||
            payload.redirectUrl.trim() === ''
          ) {
            nextRedirectUrl = null;
          } else {
            const checked = validateExternalRedirectUrl(payload.redirectUrl);
            if (!checked.ok) {
              return {
                ok: false,
                error: 'INVALID_PAYLOAD',
                message: checked.error,
              };
            }
            nextRedirectUrl = checked.url;
          }
        }

        const next = {
          enabled: payload.enabled ?? prev.enabled,
          allowLocalhost: payload.allowLocalhost ?? prev.allowLocalhost,
          redirectUrl: nextRedirectUrl,
        };

        const isLoosening =
          (prev.enabled && !next.enabled) ||
          (prev.enabled && !prev.allowLocalhost && next.allowLocalhost) ||
          (prev.enabled &&
            (prev.redirectUrl ?? null) !== (next.redirectUrl ?? null));

        if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before disabling or loosening Whitelist-Only Browsing Mode.',
          };
        }

        const updated = await deps.store.saveSettings({
          ...settings,
          whitelistOnlyMode: next,
          updatedAt: currentTime.toISOString(),
        });
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    UPDATE_ADULT_CONTENT_CONFIG: guard(
      'UPDATE_ADULT_CONTENT_CONFIG',
      async (payload) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev = settings.adultContent ?? createDefaultAdultContentConfig();

        let nextRedirectUrl: string | null = prev.redirectUrl;
        if (payload.redirectUrl !== undefined) {
          if (
            payload.redirectUrl === null ||
            payload.redirectUrl.trim() === ''
          ) {
            nextRedirectUrl = null;
          } else {
            const checked = validateExternalRedirectUrl(payload.redirectUrl);
            if (!checked.ok) {
              return {
                ok: false,
                error: 'INVALID_PAYLOAD',
                message: checked.error,
              };
            }
            nextRedirectUrl = checked.url;
          }
        }

        const next = {
          enabled: payload.enabled ?? prev.enabled,
          blockAdultDomains:
            payload.blockAdultDomains ?? prev.blockAdultDomains,
          blockAdultTlds: payload.blockAdultTlds ?? prev.blockAdultTlds,
          blockExplicitKeywords:
            payload.blockExplicitKeywords ?? prev.blockExplicitKeywords,
          enforceSafeSearch:
            payload.enforceSafeSearch ?? prev.enforceSafeSearch,
          allowExceptions: payload.allowExceptions ?? prev.allowExceptions,
          blockIncognito: payload.blockIncognito ?? prev.blockIncognito ?? false,
          scanPageContent:
            payload.scanPageContent ?? prev.scanPageContent ?? true,
          redirectUrl: nextRedirectUrl,
        };

        const isLoosening =
          (prev.enabled && !next.enabled) ||
          (prev.enabled &&
            ((prev.blockAdultDomains && !next.blockAdultDomains) ||
              (prev.blockAdultTlds && !next.blockAdultTlds) ||
              (prev.blockExplicitKeywords && !next.blockExplicitKeywords) ||
              (prev.enforceSafeSearch && !next.enforceSafeSearch) ||
              (!prev.allowExceptions && next.allowExceptions) ||
              (prev.blockIncognito === true && !next.blockIncognito) ||
              (prev.scanPageContent !== false && !next.scanPageContent) ||
              (prev.redirectUrl ?? null) !== (next.redirectUrl ?? null)));

        if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before disabling or loosening Adult Content Blocking.',
          };
        }

        const updated = await deps.store.saveSettings({
          ...settings,
          adultContent: next,
          updatedAt: currentTime.toISOString(),
        });
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    REPORT_ADULT_PAGE_DETECTED: async (payload, sender) => {
      const tabId = sender.tab?.id;
      if (typeof tabId !== 'number') {
        return { ok: true, data: { blocked: false, redirectUrl: null } };
      }
      const targetUrl = sender.tab?.url ?? payload.url;
      if (!deps.blocklistEngine) {
        return { ok: true, data: { blocked: false, redirectUrl: null } };
      }
      const result = await deps.blocklistEngine.handleContentAdultDetected(
        tabId,
        targetUrl,
        payload.signals,
      );
      return { ok: true, data: result };
    },

    GET_INCOGNITO_STATUS: guard('GET_INCOGNITO_STATUS', async () => {
      const effective = await deps.store.getEffectiveState({ now: now() });
      let allowed = false;
      try {
        allowed =
          (await browser.extension?.isAllowedIncognitoAccess?.()) ?? false;
      } catch {
        allowed = false;
      }
      const adultForcesClose = Boolean(
        effective.adultContent?.enabled &&
          effective.adultContent.blockIncognito,
      );
      const standalone =
        effective.incognitoBlocking ?? createDefaultIncognitoBlockingConfig();
      const hasActiveScheduleOrStrictPomodoro = Boolean(
        effective.activeScheduleName || effective.activeScheduleWhitelistOnly,
      );
      const standaloneActive =
        standalone.enabled &&
        (!standalone.blockDuringSchedulesOnly ||
          hasActiveScheduleOrStrictPomodoro);
      const mode = effective.isPaused
        ? null
        : adultForcesClose
          ? 'close_windows'
          : standaloneActive
            ? standalone.mode
            : null;
      const effectiveActive = mode !== null;
      return {
        ok: true,
        data: {
          allowed,
          blockIncognitoActive: effectiveActive,
          mode,
          effectiveActive,
        },
      };
    }),

    UPDATE_INCOGNITO_BLOCKING_CONFIG: guard(
      'UPDATE_INCOGNITO_BLOCKING_CONFIG',
      async (payload) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev =
          settings.incognitoBlocking ?? createDefaultIncognitoBlockingConfig();
        const next = {
          enabled: payload.enabled ?? prev.enabled,
          mode: payload.mode ?? prev.mode,
          blockDuringSchedulesOnly:
            payload.blockDuringSchedulesOnly ?? prev.blockDuringSchedulesOnly,
          warnWhenPermissionMissing:
            payload.warnWhenPermissionMissing ?? prev.warnWhenPermissionMissing,
        };

        const modeRank = (m: typeof prev.mode): number => {
          if (m === 'close_windows') return 3;
          if (m === 'block_page') return 2;
          return 1;
        };

        const isLoosening =
          (prev.enabled && !next.enabled) ||
          (prev.enabled && next.enabled && modeRank(next.mode) < modeRank(prev.mode)) ||
          (prev.enabled &&
            !prev.blockDuringSchedulesOnly &&
            next.blockDuringSchedulesOnly) ||
          (prev.enabled &&
            prev.warnWhenPermissionMissing &&
            !next.warnWhenPermissionMissing);

        if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before disabling or loosening Incognito-Mode Blocking.',
          };
        }

        const updated = await deps.store.saveSettings({
          ...settings,
          incognitoBlocking: next,
          updatedAt: currentTime.toISOString(),
        });
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    UPDATE_TAMPER_PROTECTION_CONFIG: guard(
      'UPDATE_TAMPER_PROTECTION_CONFIG',
      async (payload) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev =
          settings.tamperProtection ?? createDefaultTamperProtectionConfig();
        const next = {
          enabled: payload.enabled ?? prev.enabled,
          blockExtensionsPage:
            payload.blockExtensionsPage ?? prev.blockExtensionsPage,
          blockDeveloperToolsPages:
            payload.blockDeveloperToolsPages ?? prev.blockDeveloperToolsPages,
          onlyWhileLockedOrScheduled:
            payload.onlyWhileLockedOrScheduled ??
            prev.onlyWhileLockedOrScheduled,
          logTamperAttempts:
            payload.logTamperAttempts ?? prev.logTamperAttempts,
        };

        const isLoosening =
          (prev.enabled && !next.enabled) ||
          (prev.enabled &&
            prev.blockExtensionsPage &&
            !next.blockExtensionsPage) ||
          (prev.enabled &&
            prev.blockDeveloperToolsPages &&
            !next.blockDeveloperToolsPages) ||
          (prev.enabled &&
            !prev.onlyWhileLockedOrScheduled &&
            next.onlyWhileLockedOrScheduled) ||
          (prev.enabled && prev.logTamperAttempts && !next.logTamperAttempts);

        if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before disabling or loosening Tamper Protection.',
          };
        }

        const updated = await deps.store.saveSettings({
          ...settings,
          tamperProtection: next,
          updatedAt: currentTime.toISOString(),
        });
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    CLEAR_TAMPER_LOG: guard('CLEAR_TAMPER_LOG', async () => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      if (isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before clearing tamper attempt logs.',
        };
      }
      await deps.store.clearTamperLog();
      await publishCurrentState();
      return { ok: true, data: undefined };
    }),

    OPEN_EXTENSION_SETTINGS: guard('OPEN_EXTENSION_SETTINGS', async () => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      if (
        settings.tamperProtection?.enabled &&
        settings.tamperProtection.blockExtensionsPage &&
        !settings.isPaused &&
        isSettingsLocked(settings, currentTime.getTime())
      ) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message:
            'Unlock Friction Lock before opening browser extension settings while Tamper Protection is active.',
        };
      }
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      if (/firefox/i.test(ua)) {
        return {
          ok: true,
          data: {
            opened: false,
            manualHint:
              'Open about:addons → Extensions → FocusLayer and set "Run in Private Windows" to Allow.',
          },
        };
      }
      if (/safari/i.test(ua) && !/(chrome|chromium|crios|edg)/i.test(ua)) {
        return {
          ok: true,
          data: {
            opened: false,
            manualHint:
              'Open Safari Settings → Extensions → FocusLayer and enable "Allow in Private Browsing".',
          },
        };
      }
      const url = /edg\//i.test(ua)
        ? `edge://extensions/?id=${browser.runtime.id}`
        : `chrome://extensions/?id=${browser.runtime.id}`;
      try {
        deps.blocklistEngine?.grantExtensionSettingsBypass?.();
        await browser.tabs.create({ url });
        return { ok: true, data: { opened: true } };
      } catch {
        return {
          ok: true,
          data: {
            opened: false,
            manualHint:
              'Open your browser Extensions page, select FocusLayer, and enable "Allow in Incognito".',
          },
        };
      }
    }),

    UPDATE_POMODORO_CONFIG: guard(
      'UPDATE_POMODORO_CONFIG',
      async (payload) => {
        const currentTime = now();
        const nowMs = currentTime.getTime();
        const settings = await deps.store.getSettings();
        const prev = settings.pomodoro ?? createDefaultPomodoroConfig();
        const next = {
          workMinutes: payload.workMinutes ?? prev.workMinutes,
          shortBreakMinutes:
            payload.shortBreakMinutes ?? prev.shortBreakMinutes,
          longBreakMinutes: payload.longBreakMinutes ?? prev.longBreakMinutes,
          cyclesBeforeLongBreak:
            payload.cyclesBeforeLongBreak ?? prev.cyclesBeforeLongBreak,
          autoStartBreaks: payload.autoStartBreaks ?? prev.autoStartBreaks,
          autoStartWork: payload.autoStartWork ?? prev.autoStartWork,
          focusProfileId:
            payload.focusProfileId !== undefined
              ? payload.focusProfileId
              : prev.focusProfileId,
          strictBlockDuringFocus:
            payload.strictBlockDuringFocus ?? prev.strictBlockDuringFocus,
          pauseBlockingOnBreak:
            payload.pauseBlockingOnBreak ?? prev.pauseBlockingOnBreak,
        };

        const targetProfile =
          next.focusProfileId !== null
            ? await deps.store.getProfile(next.focusProfileId)
            : null;
        if (next.focusProfileId !== null && !targetProfile) {
          return {
            ok: false,
            error: 'PROFILE_NOT_FOUND',
            message: `Profile '${next.focusProfileId}' was not found.`,
          };
        }

        const locked = isSettingsLocked(settings, nowMs);
        let profileLoosening = false;
        if (
          locked &&
          targetProfile &&
          next.focusProfileId !== prev.focusProfileId
        ) {
          const activeProfile = await deps.store.getProfile(
            settings.activeProfileId ?? BUILT_IN_PROFILE_IDS.DEFAULT,
          );
          profileLoosening = Boolean(
            activeProfile && isProfileLoosening(activeProfile, targetProfile),
          );
        }

        const breakPauseLoosening =
          next.pauseBlockingOnBreak &&
          (next.workMinutes < prev.workMinutes ||
            next.shortBreakMinutes > prev.shortBreakMinutes ||
            next.longBreakMinutes > prev.longBreakMinutes ||
            next.cyclesBeforeLongBreak < prev.cyclesBeforeLongBreak);

        const isLoosening =
          (!prev.pauseBlockingOnBreak && next.pauseBlockingOnBreak) ||
          (prev.strictBlockDuringFocus && !next.strictBlockDuringFocus) ||
          breakPauseLoosening ||
          profileLoosening;

        if (isLoosening && locked) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before loosening Pomodoro strict blocking, focus profile, or break pause settings.',
          };
        }

        const updated = await deps.store.saveSettings({
          ...settings,
          pomodoro: next,
          updatedAt: currentTime.toISOString(),
        });
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    POMODORO_CONTROL: guard(
      'POMODORO_CONTROL',
      async ({ action, workMinutes }) => {
        const currentTime = now();
        const nowMs = currentTime.getTime();
        const settings = await deps.store.getSettings();
        const pomoEngine =
          deps.pomodoro ??
          createPomodoroEngine({
            store: deps.store,
            storageArea,
            now,
          });
        const currentState = await pomoEngine.getState(currentTime);

        const isAbortingStrictWork =
          (action === 'START' ||
            action === 'PAUSE' ||
            action === 'SKIP' ||
            action === 'STOP') &&
          currentState.status === 'RUNNING' &&
          currentState.phase === 'WORK' &&
          settings.pomodoro?.strictBlockDuringFocus === true;

        const isSkippingToPausedBreak =
          action === 'SKIP' &&
          currentState.phase === 'WORK' &&
          settings.pomodoro?.pauseBlockingOnBreak === true;

        if (
          (isAbortingStrictWork || isSkippingToPausedBreak) &&
          isSettingsLocked(settings, nowMs)
        ) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message: isSkippingToPausedBreak
              ? 'Unlock Friction Lock before skipping to a blocking-paused break.'
              : 'Unlock Friction Lock before aborting a strict Pomodoro focus session.',
          };
        }

        let nextState;
        if (action === 'START') {
          nextState = await pomoEngine.startWork(currentTime, workMinutes);
        } else if (action === 'PAUSE') {
          nextState = await pomoEngine.pause(currentTime);
        } else if (action === 'RESUME') {
          nextState = await pomoEngine.resume(currentTime);
        } else if (action === 'SKIP') {
          nextState = await pomoEngine.skipPhase(currentTime);
        } else {
          nextState = await pomoEngine.stop(currentTime);
        }

        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: nextState };
      },
    ),

    SET_WEB_USAGE_TRACKING: guard(
      'SET_WEB_USAGE_TRACKING',
      async ({ enabled }) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const updated = await deps.store.saveSettings({
          ...settings,
          trackBrowserWideUsage: enabled,
          updatedAt: currentTime.toISOString(),
        });
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    UNLOCK_SITE_TEMPORARILY: frictionExclusive(async (payload, sender) => {
        const currentTime = now();
        const nowMs = currentTime.getTime();
        const domainResult = normalizeDomainInput(payload.domain);
        if (!domainResult.ok) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: domainResult.error,
          };
        }

        const resolvedPath =
          payload.pathPrefix !== undefined
            ? normalizePathPrefix(payload.pathPrefix)
            : domainResult.pathPrefix;

        // If called from a web content script (non-extension tab), enforce same-domain scoping
        if (sender.tab !== undefined) {
          let extensionOriginPrefix = '';
          try {
            const rawPrefix = browser.runtime.getURL('/');
            extensionOriginPrefix = rawPrefix.endsWith('/')
              ? rawPrefix
              : `${rawPrefix}/`;
          } catch {
            extensionOriginPrefix = '';
          }
          const isExtensionPage =
            extensionOriginPrefix.length > 0 &&
            typeof sender.url === 'string' &&
            sender.url.startsWith(extensionOriginPrefix);

          if (!isExtensionPage) {
            const senderHost = extractRegistrableHost(sender.url ?? sender.tab.url);
            const matchesSender =
              senderHost !== null &&
              (senderHost === domainResult.domain ||
                senderHost.endsWith(`.${domainResult.domain}`));
            if (!matchesSender) {
              return {
                ok: false,
                error: 'FORBIDDEN_SENDER',
                message: 'A website tab can only request temporary access for its own domain.',
              };
            }
          }
        }

        const settings = await deps.store.getSettings();
        const siteAccess =
          settings.siteAccess ?? createDefaultSiteAccessConfig();
        if (!siteAccess.enabled) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: 'Password-Protected Website Access is not enabled.',
          };
        }

        const expectedHash =
          siteAccess.passwordHash ??
          (siteAccess.useFrictionPinFallback
            ? settings.frictionLock.pinHash
            : null);
        if (!expectedHash) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message:
              'Set a dedicated site-access password or Friction Lock PIN in Settings first.',
          };
        }

        const frictionState = await readFrictionState();
        if (
          frictionState.pinLockedUntil !== null &&
          frictionState.pinLockedUntil > nowMs
        ) {
          const secsLeft = Math.ceil(
            (frictionState.pinLockedUntil - nowMs) / 1000,
          );
          return {
            ok: false,
            error: 'RATE_LIMITED',
            message: `Too many incorrect attempts. Try again in ${secsLeft}s.`,
          };
        }

        const inputHash = await sha256Hex(payload.password);
        if (inputHash.toLowerCase() !== expectedHash.toLowerCase()) {
          const nextFailures = frictionState.pinFailures + 1;
          const lockedOut = nextFailures >= PIN_MAX_FAILURES;
          await writeFrictionState({
            ...frictionState,
            pinFailures: lockedOut ? 0 : nextFailures,
            pinLockedUntil: lockedOut ? nowMs + PIN_LOCKOUT_MS : null,
          });
          return {
            ok: false,
            error: lockedOut ? 'RATE_LIMITED' : 'INVALID_PIN',
            message: lockedOut
              ? 'Too many incorrect attempts. Locked for 60 seconds.'
              : `Incorrect password. ${PIN_MAX_FAILURES - nextFailures} attempt(s) remaining.`,
          };
        }

        await writeFrictionState({
          ...frictionState,
          pinFailures: 0,
          pinLockedUntil: null,
        });

        const chosenDuration =
          payload.durationMinutes !== undefined &&
          siteAccess.allowedDurations.includes(payload.durationMinutes)
            ? payload.durationMinutes
            : siteAccess.defaultUnlockMinutes;

        const unlock: TempSiteUnlock = {
          domain: domainResult.domain,
          ...(resolvedPath ? { pathPrefix: resolvedPath } : {}),
          unlockedAt: currentTime.toISOString(),
          expiresAt: nowMs + chosenDuration * 60_000,
        };

        let activeUnlocks: TempSiteUnlock[];
        if (deps.blocklistEngine) {
          activeUnlocks = await deps.blocklistEngine.grantTempUnlock(
            unlock,
            currentTime,
          );
        } else {
          const raw = await storageArea.get(BG_SITE_UNLOCKS_KEY);
          const existing = Array.isArray(raw[BG_SITE_UNLOCKS_KEY])
            ? (raw[BG_SITE_UNLOCKS_KEY] as TempSiteUnlock[]).filter(
                (entry) => entry.expiresAt > nowMs,
              )
            : [];
          activeUnlocks = [
            ...existing.filter(
              (entry) =>
                !(
                  entry.domain === unlock.domain &&
                  (entry.pathPrefix ?? undefined) ===
                    (unlock.pathPrefix ?? undefined)
                ),
            ),
            unlock,
          ];
          await storageArea.set({ [BG_SITE_UNLOCKS_KEY]: activeUnlocks });
        }

        await publishCurrentState();
        return { ok: true, data: { unlock, activeUnlocks } };
      }),

    REVOKE_SITE_UNLOCK: guard(
      'REVOKE_SITE_UNLOCK',
      async ({ domain, pathPrefix }) => {
        const currentTime = now();
        const domainResult = normalizeDomainInput(domain);
        if (!domainResult.ok) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: domainResult.error,
          };
        }

        const resolvedPath =
          pathPrefix !== undefined
            ? normalizePathPrefix(pathPrefix)
            : domainResult.pathPrefix;

        let activeUnlocks: TempSiteUnlock[];
        if (deps.blocklistEngine) {
          activeUnlocks = await deps.blocklistEngine.revokeTempUnlock(
            domainResult.domain,
            resolvedPath,
            currentTime,
          );
        } else {
          const raw = await storageArea.get(BG_SITE_UNLOCKS_KEY);
          const nowMs = currentTime.getTime();
          const existing = Array.isArray(raw[BG_SITE_UNLOCKS_KEY])
            ? (raw[BG_SITE_UNLOCKS_KEY] as TempSiteUnlock[]).filter(
                (entry) => entry.expiresAt > nowMs,
              )
            : [];
          activeUnlocks = existing.filter(
            (entry) =>
              !(
                entry.domain === domainResult.domain &&
                (entry.pathPrefix ?? undefined) === (resolvedPath ?? undefined)
              ),
          );
          await storageArea.set({ [BG_SITE_UNLOCKS_KEY]: activeUnlocks });
        }

        await publishCurrentState();
        return { ok: true, data: { activeUnlocks } };
      },
    ),

    UPDATE_TRACKING_MONITOR_CONFIG: guard(
      'UPDATE_TRACKING_MONITOR_CONFIG',
      async (payload) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev =
          settings.trackingMonitor ?? createDefaultTrackingMonitorConfig();
        const next = {
          enabled: payload.enabled ?? prev.enabled,
          blockDetectedTrackers:
            payload.blockDetectedTrackers ?? prev.blockDetectedTrackers,
          stripTrackingParams:
            payload.stripTrackingParams ?? prev.stripTrackingParams,
        };
        const updated = await deps.store.saveSettings({
          ...settings,
          trackingMonitor: next,
          updatedAt: currentTime.toISOString(),
        });
        await deps.trackerMonitor?.refreshConfig();
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    GET_TAB_TRACKER_SNAPSHOT: guard(
      'GET_TAB_TRACKER_SNAPSHOT',
      async ({ tabId }) => {
        return {
          ok: true,
          data: deps.trackerMonitor?.getTabSnapshot(tabId) ?? null,
        };
      },
    ),

    CLEAR_TRACKER_LOG: guard('CLEAR_TRACKER_LOG', async () => {
      await deps.store.clearTrackerLog();
      deps.trackerMonitor?.clearLiveState();
      await publishCurrentState();
      return { ok: true, data: undefined };
    }),

    UPDATE_THREAT_PROTECTION_CONFIG: guard(
      'UPDATE_THREAT_PROTECTION_CONFIG',
      async (payload) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev =
          settings.threatProtection ?? createDefaultThreatProtectionConfig();
        const next = {
          enabled: payload.enabled ?? prev.enabled,
          blockPhishing: payload.blockPhishing ?? prev.blockPhishing,
          blockMalware: payload.blockMalware ?? prev.blockMalware,
          blockCryptominers:
            payload.blockCryptominers ?? prev.blockCryptominers,
          blockScams: payload.blockScams ?? prev.blockScams,
          enableHeuristics: payload.enableHeuristics ?? prev.enableHeuristics,
          allowExceptions: payload.allowExceptions ?? prev.allowExceptions,
          showAlerts: payload.showAlerts ?? prev.showAlerts,
        };

        const isLoosening =
          (prev.enabled && !next.enabled) ||
          (prev.blockPhishing && !next.blockPhishing) ||
          (prev.blockMalware && !next.blockMalware) ||
          (prev.blockCryptominers && !next.blockCryptominers) ||
          (prev.blockScams && !next.blockScams) ||
          (prev.enableHeuristics && !next.enableHeuristics) ||
          (!prev.allowExceptions && next.allowExceptions);

        if (isLoosening && isSettingsLocked(settings, currentTime.getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before disabling or loosening Threat Protection.',
          };
        }

        const updated = await deps.store.saveSettings({
          ...settings,
          threatProtection: next,
          updatedAt: currentTime.toISOString(),
        });
        await deps.threatMonitor?.refreshConfig();
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    GET_TAB_THREAT_SNAPSHOT: guard(
      'GET_TAB_THREAT_SNAPSHOT',
      async ({ tabId }) => {
        return {
          ok: true,
          data: deps.threatMonitor?.getTabSnapshot(tabId) ?? null,
        };
      },
    ),

    DISMISS_THREAT_ALERTS: guard('DISMISS_THREAT_ALERTS', async () => {
      const updated = await deps.store.acknowledgeThreatAlerts(now());
      await publishCurrentState();
      return { ok: true, data: updated };
    }),

    CLEAR_THREAT_LOG: guard('CLEAR_THREAT_LOG', async () => {
      await deps.store.clearThreatLog();
      deps.threatMonitor?.clearLiveState();
      await publishCurrentState();
      return { ok: true, data: undefined };
    }),

    ALLOW_THREAT_DOMAIN_EXCEPTION: guard(
      'ALLOW_THREAT_DOMAIN_EXCEPTION',
      async ({ domain }) => {
        const currentTime = now();
        const domainResult = normalizeDomainInput(domain);
        if (!domainResult.ok) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: domainResult.error,
          };
        }
        const [settings, existing] = await Promise.all([
          deps.store.getSettings(),
          deps.store.getDomainExceptions(),
        ]);
        const threatConfig =
          settings.threatProtection ?? createDefaultThreatProtectionConfig();
        if (!threatConfig.allowExceptions) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message:
              'Domain exceptions are disabled for Threat Protection in Settings.',
          };
        }
        if (isSettingsLocked(settings, currentTime.getTime())) {
          return {
            ok: false,
            error: 'LOCKED_BY_FRICTION',
            message:
              'Unlock Friction Lock before trusting a blocked threat domain.',
          };
        }
        const existingIndex = existing.findIndex(
          (entry) =>
            entry.domain === domainResult.domain && !entry.pathPrefix,
        );
        const next: DomainExceptionEntry[] =
          existingIndex >= 0
            ? existing.map((entry, idx) =>
                idx === existingIndex ? { ...entry, enabled: true } : entry,
              )
            : [
                ...existing,
                {
                  id: crypto.randomUUID(),
                  domain: domainResult.domain,
                  matchSubdomains: true,
                  label: 'Trusted (false positive)',
                  enabled: true,
                  createdAt: currentTime.toISOString(),
                },
              ];
        const saved = await deps.store.saveDomainExceptions(next);
        await deps.threatMonitor?.refreshConfig();
        await deps.blocklistEngine?.syncRules();
        await publishCurrentState();
        return { ok: true, data: { entries: saved } };
      },
    ),

    UPDATE_EMAIL_MONITOR_CONFIG: guard(
      'UPDATE_EMAIL_MONITOR_CONFIG',
      async (payload) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev =
          settings.emailMonitor ?? createDefaultEmailMonitorConfig();
        const nextTrusted =
          payload.trustedSenderDomains !== undefined
            ? [
                ...new Set(
                  payload.trustedSenderDomains
                    .map((raw) => normalizeDomainInput(raw))
                    .filter((res): res is { ok: true; domain: string; pathPrefix?: string } => res.ok)
                    .map((res) => res.domain),
                ),
              ].slice(0, 200)
            : prev.trustedSenderDomains;

        const next = {
          enabled: payload.enabled ?? prev.enabled,
          showInlineBanner: payload.showInlineBanner ?? prev.showInlineBanner,
          scanLinks: payload.scanLinks ?? prev.scanLinks,
          scanAttachments: payload.scanAttachments ?? prev.scanAttachments,
          detectSpoofing: payload.detectSpoofing ?? prev.detectSpoofing,
          trustedSenderDomains: nextTrusted,
        };

        const updated = await deps.store.saveSettings({
          ...settings,
          emailMonitor: next,
          updatedAt: currentTime.toISOString(),
        });
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    REPORT_SUSPICIOUS_EMAIL: async (payload, sender) => {
      const senderUrl = sender.tab?.url;
      let providerFromSender = null;
      if (senderUrl) {
        try {
          providerFromSender = resolveWebmailProvider(
            new URL(senderUrl).hostname,
          );
        } catch {
          providerFromSender = null;
        }
      }
      if (!providerFromSender) {
        return { ok: true, data: { recorded: false, unreadCount: 0 } };
      }

      const currentTime = now();
      const settings = await deps.store.getSettings();
      const emailConfig =
        settings.emailMonitor ?? createDefaultEmailMonitorConfig();
      if (!emailConfig.enabled || settings.isPaused) {
        return { ok: true, data: { recorded: false, unreadCount: 0 } };
      }

      const senderDomain = payload.senderDomain.trim().toLowerCase();
      if (
        senderDomain &&
        emailConfig.trustedSenderDomains.some(
          (d) => senderDomain === d || senderDomain.endsWith(`.${d}`),
        )
      ) {
        return { ok: true, data: { recorded: false, unreadCount: 0 } };
      }

      const { log, recorded } = await deps.store.recordEmailAlert(
        {
          id: crypto.randomUUID(),
          fingerprint: payload.fingerprint,
          timestamp: currentTime.toISOString(),
          dateKey: getLocalDateKey(currentTime),
          provider: providerFromSender,
          senderDomain,
          senderMasked: payload.senderMasked,
          subjectPreview: payload.subjectPreview,
          riskLevel: payload.riskLevel,
          score: payload.score,
          reasons: payload.reasons.slice(0, 10),
          suspiciousLinkCount: payload.suspiciousLinkCount,
          dangerousAttachmentCount: payload.dangerousAttachmentCount,
        },
        currentTime,
      );

      const lastAckMs = log.lastAcknowledgedAt
        ? Date.parse(log.lastAcknowledgedAt)
        : 0;
      const unreadCount = log.events.filter((e) => {
        const ts = Date.parse(e.timestamp);
        return !Number.isNaN(ts) && ts > lastAckMs;
      }).length;

      if (recorded) {
        await publishCurrentState();
      }
      return { ok: true, data: { recorded, unreadCount } };
    },

    DISMISS_EMAIL_ALERTS: guard('DISMISS_EMAIL_ALERTS', async () => {
      const updated = await deps.store.acknowledgeEmailAlerts(now());
      await publishCurrentState();
      return { ok: true, data: updated };
    }),

    CLEAR_EMAIL_ALERT_LOG: guard('CLEAR_EMAIL_ALERT_LOG', async () => {
      await deps.store.clearEmailAlertLog();
      await publishCurrentState();
      return { ok: true, data: undefined };
    }),

    TRUST_EMAIL_SENDER_DOMAIN: guard(
      'TRUST_EMAIL_SENDER_DOMAIN',
      async ({ domain }) => {
        const currentTime = now();
        const result = normalizeDomainInput(domain);
        if (!result.ok) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: result.error,
          };
        }
        const settings = await deps.store.getSettings();
        const prev =
          settings.emailMonitor ?? createDefaultEmailMonitorConfig();
        const merged = [
          ...new Set([...prev.trustedSenderDomains, result.domain]),
        ].slice(0, 200);
        const updated = await deps.store.saveSettings({
          ...settings,
          emailMonitor: { ...prev, trustedSenderDomains: merged },
          updatedAt: currentTime.toISOString(),
        });
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    UPDATE_PII_MONITOR_CONFIG: guard(
      'UPDATE_PII_MONITOR_CONFIG',
      async (payload) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev = settings.piiMonitor ?? createDefaultPiiMonitorConfig();
        const nextTrusted =
          payload.trustedDomains !== undefined
            ? [
                ...new Set(
                  payload.trustedDomains
                    .map((raw) => normalizeDomainInput(raw))
                    .filter(
                      (
                        res,
                      ): res is { ok: true; domain: string; pathPrefix?: string } =>
                        res.ok,
                    )
                    .map((res) => res.domain),
                ),
              ].slice(0, 200)
            : prev.trustedDomains;

        const next = {
          enabled: payload.enabled ?? prev.enabled,
          showInlineBanner: payload.showInlineBanner ?? prev.showInlineBanner,
          scanUrls: payload.scanUrls ?? prev.scanUrls,
          scanForms: payload.scanForms ?? prev.scanForms,
          warnInsecureHttp: payload.warnInsecureHttp ?? prev.warnInsecureHttp,
          monitoredIdentities: prev.monitoredIdentities,
          trustedDomains: nextTrusted,
        };

        const updated = await deps.store.saveSettings({
          ...settings,
          piiMonitor: next,
          updatedAt: currentTime.toISOString(),
        });
        await deps.piiMonitor?.refreshConfig();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    ADD_MONITORED_IDENTITY: guard(
      'ADD_MONITORED_IDENTITY',
      async ({ kind, value }) => {
        const normalized = normalizeIdentityValue(kind, value);
        if (!normalized) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message:
              kind === 'email'
                ? 'Enter a valid email address.'
                : 'Enter a valid phone number (7–15 digits).',
          };
        }
        const valueHash = await sha256Hex(normalized);
        const maskedLabel = maskIdentityValue(kind, value);
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev = settings.piiMonitor ?? createDefaultPiiMonitorConfig();
        if (prev.monitoredIdentities.length >= 50) {
          return {
            ok: false,
            error: 'INVALID_PAYLOAD',
            message: 'Maximum of 50 monitored identities reached.',
          };
        }
        if (
          prev.monitoredIdentities.some(
            (item) => item.kind === kind && item.valueHash === valueHash,
          )
        ) {
          return { ok: true, data: settings };
        }
        const updated = await deps.store.saveSettings({
          ...settings,
          piiMonitor: {
            ...prev,
            monitoredIdentities: [
              ...prev.monitoredIdentities,
              {
                id: crypto.randomUUID(),
                kind,
                maskedLabel,
                valueHash,
                createdAt: currentTime.toISOString(),
              },
            ],
          },
          updatedAt: currentTime.toISOString(),
        });
        await deps.piiMonitor?.refreshConfig();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    REMOVE_MONITORED_IDENTITY: guard(
      'REMOVE_MONITORED_IDENTITY',
      async ({ id }) => {
        const currentTime = now();
        const settings = await deps.store.getSettings();
        const prev = settings.piiMonitor ?? createDefaultPiiMonitorConfig();
        const updated = await deps.store.saveSettings({
          ...settings,
          piiMonitor: {
            ...prev,
            monitoredIdentities: prev.monitoredIdentities.filter(
              (item) => item.id !== id,
            ),
          },
          updatedAt: currentTime.toISOString(),
        });
        await deps.piiMonitor?.refreshConfig();
        await publishCurrentState();
        return { ok: true, data: updated };
      },
    ),

    REPORT_PII_LEAK: async (payload, sender) => {
      const senderUrl = sender.tab?.url;
      const domain = extractRegistrableHost(senderUrl);
      if (!domain || isPrivateOrLoopbackHost(domain)) {
        return { ok: true, data: { recorded: false, unreadCount: 0 } };
      }

      const currentTime = now();
      const settings = await deps.store.getSettings();
      const piiConfig = settings.piiMonitor ?? createDefaultPiiMonitorConfig();
      if (!piiConfig.enabled || settings.isPaused) {
        return { ok: true, data: { recorded: false, unreadCount: 0 } };
      }
      if (
        payload.leakType === 'insecure_password' &&
        !piiConfig.warnInsecureHttp
      ) {
        return { ok: true, data: { recorded: false, unreadCount: 0 } };
      }
      if (
        payload.leakType !== 'insecure_password' &&
        (payload.source === 'form_input' ||
          payload.source === 'clipboard_paste') &&
        !piiConfig.scanForms
      ) {
        return { ok: true, data: { recorded: false, unreadCount: 0 } };
      }

      if (
        piiConfig.trustedDomains.some(
          (d) => domain === d || domain.endsWith(`.${d}`),
        )
      ) {
        return { ok: true, data: { recorded: false, unreadCount: 0 } };
      }

      const fingerprint = computePiiLeakFingerprint(
        domain,
        payload.leakType,
        payload.source,
        payload.redactedPreview,
      );
      const { log, recorded } = await deps.store.recordPiiLeak(
        {
          id: crypto.randomUUID(),
          fingerprint,
          timestamp: currentTime.toISOString(),
          dateKey: getLocalDateKey(currentTime),
          domain,
          leakType: payload.leakType,
          severity: payload.severity,
          source: payload.source,
          label: payload.label,
          redactedPreview: payload.redactedPreview,
        },
        currentTime,
      );

      const lastAckMs = log.lastAcknowledgedAt
        ? Date.parse(log.lastAcknowledgedAt)
        : 0;
      const unreadCount = log.events.filter((e) => {
        const ts = Date.parse(e.timestamp);
        return !Number.isNaN(ts) && ts > lastAckMs;
      }).length;

      if (recorded) {
        await publishCurrentState();
      }
      return { ok: true, data: { recorded, unreadCount } };
    },

    DISMISS_PII_ALERTS: guard('DISMISS_PII_ALERTS', async () => {
      const updated = await deps.store.acknowledgePiiAlerts(now());
      await publishCurrentState();
      return { ok: true, data: updated };
    }),

    DISMISS_ALL_SECURITY_ALERTS: guard(
      'DISMISS_ALL_SECURITY_ALERTS',
      async () => {
        const currentTime = now();
        await Promise.all([
          deps.store.acknowledgeThreatAlerts(currentTime),
          deps.store.acknowledgeEmailAlerts(currentTime),
          deps.store.acknowledgePiiAlerts(currentTime),
        ]);
        await publishCurrentState();
        return { ok: true, data: { dismissedAt: currentTime.toISOString() } };
      },
    ),

    CLEAR_PII_LEAK_LOG: guard('CLEAR_PII_LEAK_LOG', async () => {
      await deps.store.clearPiiLeakLog();
      deps.piiMonitor?.clearLiveState();
      await publishCurrentState();
      return { ok: true, data: undefined };
    }),

    TRUST_PII_DOMAIN: guard('TRUST_PII_DOMAIN', async ({ domain }) => {
      const currentTime = now();
      const result = normalizeDomainInput(domain);
      if (!result.ok) {
        return {
          ok: false,
          error: 'INVALID_PAYLOAD',
          message: result.error,
        };
      }
      const settings = await deps.store.getSettings();
      const prev = settings.piiMonitor ?? createDefaultPiiMonitorConfig();
      const merged = [
        ...new Set([...prev.trustedDomains, result.domain]),
      ].slice(0, 200);
      const updated = await deps.store.saveSettings({
        ...settings,
        piiMonitor: { ...prev, trustedDomains: merged },
        updatedAt: currentTime.toISOString(),
      });
      await deps.piiMonitor?.refreshConfig();
      await publishCurrentState();
      return { ok: true, data: updated };
    }),

    RESET_ALL_SETTINGS: guard('RESET_ALL_SETTINGS', async () => {
      const currentTime = now();
      const settings = await deps.store.getSettings();
      if (isSettingsLocked(settings, currentTime.getTime())) {
        return {
          ok: false,
          error: 'LOCKED_BY_FRICTION',
          message: 'Unlock Friction Lock before resetting all settings.',
        };
      }

      await writeFrictionState({ ...DEFAULT_FRICTION_STATE });
      await storageArea.set({ [BG_SITE_UNLOCKS_KEY]: [] });
      if (deps.pomodoro) {
        await deps.pomodoro.stop(currentTime);
      } else {
        await storageArea.remove(BG_POMODORO_STATE_KEY);
      }
      const resetSettings = await deps.store.resetAllSettings(currentTime);
      deps.trackerMonitor?.clearLiveState();
      deps.threatMonitor?.clearLiveState();
      deps.piiMonitor?.clearLiveState();
      await deps.trackerMonitor?.refreshConfig();
      await deps.threatMonitor?.refreshConfig();
      await deps.piiMonitor?.refreshConfig();
      await deps.timeTracker.resetMidnight(currentTime);
      await deps.scheduler.evaluateSchedules(currentTime);
      await deps.analytics.scheduleMidnightAlarm(currentTime);
      await deps.blocklistEngine?.syncRules();
      await publishCurrentState();
      return { ok: true, data: resetSettings };
    }),
  });
}
