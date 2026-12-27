import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { browser, type Browser } from 'wxt/browser';
import {
  BG_POMODORO_STATE_KEY,
  BG_SITE_UNLOCKS_KEY,
} from '../background/constants.ts';
import { onBroadcastEvent, sendRequest } from '../messaging/bus.ts';
import type { SiteAdapter } from '../sites/types.ts';
import {
  storageStore as defaultStorageStore,
  type StorageStore,
} from '../storage/store.ts';
import {
  createAllOffPlatformRules,
  resolveRuleValue,
} from '../storage/switchRegistry.ts';
import { createDefaultBlockedPageAppearance } from '../storage/defaults.ts';
import {
  extractRegistrableHost,
  isHostTemporarilyUnlocked,
} from '../utils/domainMatcher.ts';
import {
  STORAGE_KEYS,
  type AnalyticsBatchEvent,
  type EffectiveState,
} from '../types/index.ts';
import {
  createAnalyticsBuffer,
  type ItemsHiddenEvent,
} from './analyticsBuffer.ts';
import {
  clearAllCounted,
  clearCountedByRule,
  markElementCounted,
} from './counting.ts';
import { createCssManager } from './cssManager.ts';
import {
  KEYWORD_MUTER_RULE_KEY,
  applyKeywordMuter,
  clearKeywordMuter,
} from './keywordMuter.ts';
import { createMediaGuard } from './mediaGuard.ts';
import { createScopedObserver, yieldToMain } from './observer.ts';
import { mountIntentionalityOverlay } from './overlays/IntentionalityOverlay.tsx';
import {
  mountLimitBlockedOverlay,
  type MountedLimitOverlay,
} from './overlays/LimitBlockedOverlay.tsx';
import {
  mountSiteBlockedOverlay,
  type MountedSiteBlockedOverlay,
} from './overlays/SiteBlockedOverlay.tsx';
import type { MountedShadowUi } from './overlays/shadowMount.ts';
import {
  PLACEHOLDER_HOST_ATTR,
  collapseWithPlaceholder,
  restoreAllPlaceholders,
  restorePlaceholdersByRule,
} from './placeholder.ts';
import { createSpaRouter, type BlockedRedirectEvent } from './spaRouter.ts';
import { createVisualModifiersController } from './visualModifiers.ts';
import {
  applyWhitelistToState,
  detectCurrentIdentifiers,
  pickPrimaryPageIdentity,
  resolveExemptRules,
} from './whitelist.ts';
import {
  applyZappedElements,
  clearZappedStyles,
  createElementZapper,
  highlightSelectorTemporarily,
} from './zapper.ts';

const IGNORED_STORAGE_KEYS = new Set<string>([
  STORAGE_KEYS.ANALYTICS,
  STORAGE_KEYS.LIMITS,
  STORAGE_KEYS.WEB_USAGE,
  STORAGE_KEYS.TRACKER_LOG,
  STORAGE_KEYS.THREAT_LOG,
  STORAGE_KEYS.EMAIL_ALERT_LOG,
  STORAGE_KEYS.PII_LEAK_LOG,
  STORAGE_KEYS.TAMPER_LOG,
]);
const ELEMENT_CHUNK_BUDGET_MS = 50;

function sameStringSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export interface ContentEngineOptions {
  adapter: SiteAdapter;
  ctx?: ContentScriptContext;
  doc?: Document;
  win?: Window;
  sessionStorage?: Storage | null;
  storageStore?: StorageStore;
  throttleMs?: number;
  navigate?: (targetUrl: string) => void;
  openOptions?: () => void;
  onBlockedRedirect?: (event: BlockedRedirectEvent) => void;
  onItemsHidden?: (event: ItemsHiddenEvent) => void;
  sendAnalyticsBatch?: (events: AnalyticsBatchEvent[]) => Promise<unknown>;
}

/**
 * Coordinates FocusLayer's reusable runtime content engine for a single site
 * adapter: zero-FOUC CSS state toggling, scoped DOM observation, hidden media
 * auto-pause, scroll-safe placeholders, SPA route interception, batched
 * analytics, and live updates via `STATE_UPDATED` & `storage.onChanged`.
 */
export function createContentEngine(options: ContentEngineOptions) {
  const { adapter } = options;
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const store = options.storageStore ?? defaultStorageStore;

  const cssManager = createCssManager({
    platform: adapter.platform,
    siteCss: adapter.staticCss,
    doc,
    storage: options.sessionStorage,
  });

  const mediaGuard = createMediaGuard({ doc });

  const visualModifiers = createVisualModifiersController({
    doc,
    mediaGuard,
  });

  const analyticsBuffer = createAnalyticsBuffer({
    doc,
    win,
    sendBatch: options.sendAnalyticsBatch,
    onItemsHidden: options.onItemsHidden,
  });

  const spaRouter = createSpaRouter({
    platform: adapter.platform,
    routes: adapter.blockedRoutes,
    win,
    navigate: options.navigate,
    onBlockedRedirect: (event) => {
      options.onBlockedRedirect?.(event);
      void analyticsBuffer.recordImmediate({
        platform: event.platform,
        contentType: event.contentType,
        count: 1,
        isRedirect: true,
      });
    },
  });

  let rawState: EffectiveState | null = null;
  let currentState: EffectiveState | null = null;
  let currentExemptRules = new Set<string>();
  let lastKeywordsSignature = '';
  let stateEpoch = 0;
  let started = false;
  let destroyed = false;
  let limitForcedMinutes: number | null = null;
  let limitOverlay: MountedLimitOverlay | null = null;
  let siteBlockedOverlay: MountedSiteBlockedOverlay | null = null;
  let intentionalityOverlay: MountedShadowUi | null = null;
  let unsubBroadcast: (() => void) | null = null;
  let unsubZapperBroadcast: (() => void) | null = null;
  let unsubLimitBroadcast: (() => void) | null = null;
  let pageContextListener:
    | ((
        message: unknown,
        sender: Browser.runtime.MessageSender,
        sendResponse: (response?: unknown) => void,
      ) => undefined)
    | null = null;
  let storageChangedListener:
    | ((
        changes: Record<string, Browser.storage.StorageChange>,
        areaName: string,
      ) => void)
    | null = null;

  const intentAckKey = `__focuslayer_intent_ack__:${adapter.platform}`;
  const sessionStore: Storage | null = (() => {
    if (options.sessionStorage !== undefined) return options.sessionStorage;
    try {
      return typeof win.sessionStorage !== 'undefined'
        ? win.sessionStorage
        : null;
    } catch {
      return null;
    }
  })();

  const zapper = createElementZapper({
    platform: adapter.platform,
    doc,
    win,
    ctx: options.ctx,
    storageStore: store,
    mediaGuard,
    recordHidden: (contentType, count = 1) => {
      analyticsBuffer.record({
        platform: adapter.platform,
        contentType,
        count,
      });
    },
    getZapped: () => rawState?.zapped ?? [],
    onZappedChange: (entries) => {
      if (rawState) {
        rawState = { ...rawState, zapped: entries };
      }
      if (currentState) {
        currentState = { ...currentState, zapped: entries };
      }
    },
  });

  function getIntentSessionState(): {
    mode: 'none' | 'acked' | 'break';
    remainingBreakSec: number;
  } {
    if (!sessionStore) return { mode: 'none', remainingBreakSec: 0 };
    try {
      const raw = sessionStore.getItem(intentAckKey);
      if (raw === '1') {
        return { mode: 'acked', remainingBreakSec: 0 };
      }
      if (raw && raw.startsWith('break:')) {
        const expiresAt = Number(raw.slice('break:'.length));
        if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
          return {
            mode: 'break',
            remainingBreakSec: Math.ceil((expiresAt - Date.now()) / 1000),
          };
        }
        sessionStore.removeItem(intentAckKey);
      }
    } catch {
      // Ignore restricted sessionStorage errors.
    }
    return { mode: 'none', remainingBreakSec: 0 };
  }

  function setIntentAcknowledged(ack: boolean): void {
    if (!sessionStore) return;
    try {
      if (ack) {
        sessionStore.setItem(intentAckKey, '1');
      } else {
        sessionStore.removeItem(intentAckKey);
      }
    } catch {
      // Ignore restricted sessionStorage errors.
    }
  }

  function setIntentBreakExpiry(durationMinutes: number): void {
    if (!sessionStore) return;
    try {
      const expiresAt = Date.now() + durationMinutes * 60_000;
      sessionStore.setItem(intentAckKey, `break:${expiresAt}`);
    } catch {
      // Ignore restricted sessionStorage errors.
    }
  }

  function openOptionsPage(hash: string = 'limits'): void {
    if (options.openOptions) {
      options.openOptions();
      return;
    }
    void sendRequest('OPEN_OPTIONS_PAGE', { hash });
  }

  function leaveSite(): void {
    try {
      if (win.history.length > 1) {
        win.history.back();
        return;
      }
    } catch {
      // Ignore history errors.
    }
    if (options.navigate) {
      options.navigate('about:blank');
    } else {
      win.location.assign('about:blank');
    }
  }

  function unmountIntentionality(): void {
    if (intentionalityOverlay) {
      intentionalityOverlay.remove();
      intentionalityOverlay = null;
    }
  }

  function unmountLimitOverlay(): void {
    if (limitOverlay) {
      limitOverlay.remove();
      limitOverlay = null;
    }
  }

  function unmountSiteBlockedOverlay(): void {
    if (siteBlockedOverlay) {
      siteBlockedOverlay.remove();
      siteBlockedOverlay = null;
    }
  }

  function isSiteBlocked(state: EffectiveState): boolean {
    return resolveRuleValue(state.rules, adapter.platform, 'block_entire_site');
  }

  function isDailyLimitExceeded(state: EffectiveState): boolean {
    if (limitForcedMinutes !== null) return true;
    const entry = state.limits[adapter.platform];
    if (!entry.enabled) return false;
    return entry.usedSecondsToday >= entry.dailyLimitMinutes * 60;
  }

  function syncOverlays(state: EffectiveState): void {
    if (destroyed) return;

    if (isDailyLimitExceeded(state)) {
      unmountIntentionality();
      unmountSiteBlockedOverlay();
      mediaGuard.silenceMediaInContainer(doc);
      const entry = state.limits[adapter.platform];
      const limitMinutes = limitForcedMinutes ?? entry.dailyLimitMinutes;
      const limitProps = {
        platform: adapter.platform,
        hostname: win.location.hostname,
        usedSecondsToday: entry.usedSecondsToday,
        dailyLimitMinutes: limitMinutes,
        isFrictionLocked: state.isFrictionLocked,
        blockedPageAppearance: state.blockedPageAppearance,
        onCloseTab: leaveSite,
        onOpenOptions: () => openOptionsPage('limits'),
      };
      if (limitOverlay) {
        limitOverlay.update(limitProps);
      } else {
        limitOverlay = mountLimitBlockedOverlay({
          ...limitProps,
          doc,
          ctx: options.ctx,
        });
      }
      return;
    }

    unmountLimitOverlay();

    if (isSiteBlocked(currentState ?? state)) {
      unmountIntentionality();
      const canPasswordUnlock = Boolean(
        state.siteAccess?.enabled && state.siteAccess.hasPassword,
      );
      if (state.blockedPageAppearance?.showOnFullSiteBlock || canPasswordUnlock) {
        const siteBlockedProps = {
          platform: adapter.platform,
          hostname: win.location.hostname,
          appearance:
            state.blockedPageAppearance?.showOnFullSiteBlock
              ? state.blockedPageAppearance
              : {
                  ...(state.blockedPageAppearance ??
                    createDefaultBlockedPageAppearance()),
                  mode: 'none' as const,
                },
          isFrictionLocked: state.isFrictionLocked,
          siteAccess: state.siteAccess,
          onUnlockSite: canPasswordUnlock
            ? async (password: string, durationMinutes: number) => {
                const domain =
                  extractRegistrableHost(win.location.href) ??
                  win.location.hostname;
                const res = await sendRequest('UNLOCK_SITE_TEMPORARILY', {
                  domain,
                  password,
                  durationMinutes,
                });
                if (!res.ok) {
                  return { ok: false, message: res.message };
                }
                await refreshStateFromStorage();
                return { ok: true };
              }
            : undefined,
          onLeaveSite: leaveSite,
          onOpenOptions: () => openOptionsPage('controls'),
        };
        if (siteBlockedOverlay) {
          siteBlockedOverlay.update(siteBlockedProps);
        } else {
          siteBlockedOverlay = mountSiteBlockedOverlay({
            ...siteBlockedProps,
            doc,
            ctx: options.ctx,
          });
        }
      } else {
        unmountSiteBlockedOverlay();
      }
      return;
    }

    unmountSiteBlockedOverlay();

    const sessionState = getIntentSessionState();
    const shouldRestoreBreak = sessionState.mode === 'break';
    const shouldShowIntent =
      sessionState.mode === 'none' &&
      state.intentionality.enabled &&
      state.intentionality.platforms.includes(adapter.platform);

    if ((shouldShowIntent || shouldRestoreBreak) && !intentionalityOverlay) {
      const entry = state.limits[adapter.platform];
      intentionalityOverlay = mountIntentionalityOverlay({
        platform: adapter.platform,
        hostname: win.location.hostname,
        delaySeconds: state.intentionality.delaySeconds,
        initialBreakSeconds: shouldRestoreBreak
          ? sessionState.remainingBreakSec
          : undefined,
        quickIntents: state.intentionality.quickIntents,
        dailyLimit: entry,
        doc,
        ctx: options.ctx,
        onSelectIntent: (action, meta) => {
          if (action === 'TIMED_BREAK') {
            setIntentBreakExpiry(meta?.durationMinutes ?? 10);
            // Keep overlay mounted so its floating break timer pill remains visible.
            return;
          }
          setIntentAcknowledged(true);
          unmountIntentionality();
          if (meta?.targetUrl && meta.targetUrl !== win.location.href) {
            if (options.navigate) {
              options.navigate(meta.targetUrl);
            } else {
              win.location.assign(meta.targetUrl);
            }
          }
        },
        onContinueAnyway: () => {
          setIntentAcknowledged(true);
          unmountIntentionality();
        },
        onLeaveSite: leaveSite,
        onBreakExpired: () => {
          setIntentAcknowledged(false);
          unmountIntentionality();
          if (rawState) {
            syncOverlays(rawState);
          }
        },
      });
    } else if (
      !(
        state.intentionality.enabled &&
        state.intentionality.platforms.includes(adapter.platform)
      ) &&
      !shouldRestoreBreak &&
      intentionalityOverlay
    ) {
      unmountIntentionality();
    }
  }

  const observer = createScopedObserver({
    containerSelectors: adapter.containerSelectors,
    doc,
    throttleMs: options.throttleMs,
    onMutationBatch: () => {
      adapter.syncRoute?.({ doc, win });
      spaRouter.checkCurrentRoute();
    },
  });

  function releaseNonPlaceholderRule(ruleKey: string): void {
    for (const target of adapter.domTargets) {
      if (target.ruleKey !== ruleKey || target.usePlaceholder) continue;
      let matched: NodeListOf<Element>;
      try {
        matched = doc.querySelectorAll(target.selector);
      } catch {
        continue;
      }
      for (const el of matched) {
        if (target.containsMedia) {
          mediaGuard.releaseMediaInContainer(el);
        }
      }
    }
  }

  async function processDomTargets(
    roots: readonly Element[],
    context: { isFullScan: boolean },
  ): Promise<void> {
    const stateSnapshot = currentState;
    if (!stateSnapshot || stateSnapshot.isPaused === true || destroyed) return;

    // Re-check whitelist identifiers after async SPA hydration (e.g., YouTube watch owner)
    if (rawState && rawState.whitelist.length > 0) {
      const detectedIds = detectCurrentIdentifiers(adapter.platform, doc, win);
      const nextExempt = resolveExemptRules(
        rawState.whitelist,
        adapter.platform,
        detectedIds,
      );
      if (!sameStringSet(nextExempt, currentExemptRules)) {
        applyState(rawState);
        return;
      }
    }

    const activeHiddenSelectors: string[] = [];
    let deadline = performance.now() + ELEMENT_CHUNK_BUDGET_MS;

    if (isSiteBlocked(stateSnapshot)) {
      mediaGuard.silenceMediaInContainer(doc);
      return;
    }

    for (const target of adapter.domTargets) {
      if (destroyed || currentState !== stateSnapshot) return;
      if (
        !resolveRuleValue(stateSnapshot.rules, adapter.platform, target.ruleKey)
      ) {
        continue;
      }

      if (target.containsMedia) {
        activeHiddenSelectors.push(target.selector);
      }

      for (const root of roots) {
        if (destroyed || currentState !== stateSnapshot) return;
        const matched: Element[] = [];
        try {
          if (root.matches(target.selector)) {
            matched.push(root);
          }
          const descendants = root.querySelectorAll(target.selector);
          for (const el of descendants) {
            matched.push(el);
          }
        } catch {
          continue;
        }

        let newlyHidden = 0;
        for (const el of matched) {
          if (destroyed || currentState !== stateSnapshot) return;

          if (target.usePlaceholder) {
            if (el.parentElement?.closest(`[${PLACEHOLDER_HOST_ATTR}="true"]`)) {
              continue;
            }
            const collapsed = collapseWithPlaceholder(el as HTMLElement, {
              ruleKey: target.ruleKey,
              contentType: target.contentType,
              label: target.placeholderLabel,
              collapsedHeightPx: target.collapsedHeightPx,
              mediaGuard,
            });
            if (collapsed && markElementCounted(el, target.ruleKey)) {
              newlyHidden += 1;
            }
          } else {
            if (el.parentElement?.closest(target.selector)) {
              continue;
            }
            if (markElementCounted(el, target.ruleKey)) {
              newlyHidden += 1;
            }
            if (target.containsMedia) {
              mediaGuard.silenceMediaInContainer(el);
            }
          }

          if (performance.now() >= deadline) {
            await yieldToMain();
            deadline = performance.now() + ELEMENT_CHUNK_BUDGET_MS;
          }
        }

        if (newlyHidden > 0) {
          analyticsBuffer.record({
            platform: adapter.platform,
            contentType: target.contentType,
            count: newlyHidden,
          });
        }
      }
    }

    if (destroyed || currentState !== stateSnapshot) return;

    // Also silence any newly mounted media inside hidden CSS / placeholder nodes
    mediaGuard.scanHiddenMedia(roots, activeHiddenSelectors);
    visualModifiers.enforceOnRoots(roots);

    const isKeywordExempt =
      currentExemptRules.has('*') ||
      currentExemptRules.has('all') ||
      currentExemptRules.has(KEYWORD_MUTER_RULE_KEY);

    applyKeywordMuter({
      platform: adapter.platform,
      roots,
      keywords: stateSnapshot.keywords,
      mediaGuard,
      isExempt: isKeywordExempt,
      recordHidden: (contentType, count = 1) => {
        analyticsBuffer.record({
          platform: adapter.platform,
          contentType,
          count,
        });
      },
    });

    applyZappedElements({
      platform: adapter.platform,
      hostname: win.location.hostname,
      zapped: stateSnapshot.zapped,
      doc,
      mediaGuard,
      recordHidden: (contentType, count = 1) => {
        analyticsBuffer.record({
          platform: adapter.platform,
          contentType,
          count,
        });
      },
    });

    adapter.processDom?.({
      platform: adapter.platform,
      doc,
      win,
      roots,
      isFullScan: context.isFullScan,
      state: stateSnapshot,
      collapseElement: (el, placeholderOpts) =>
        collapseWithPlaceholder(el, { ...placeholderOpts, mediaGuard }),
      silenceMedia: (root) => mediaGuard.silenceMediaInContainer(root),
      isMediaUserAllowed: (media) => mediaGuard.isUserAllowed(media),
      markCounted: markElementCounted,
      recordHidden: (contentType, count = 1) => {
        analyticsBuffer.record({
          platform: adapter.platform,
          contentType,
          count,
        });
      },
    });
  }

  function applyState(nextRawState: EffectiveState): void {
    if (destroyed) return;
    stateEpoch += 1;

    rawState = nextRawState;

    // Master Pause: turn off all CSS rules, visual modifiers, zapped styles,
    // keyword placeholders, and overlays immediately without losing saved rules.
    if (nextRawState.isPaused === true) {
      unmountIntentionality();
      unmountLimitOverlay();
      unmountSiteBlockedOverlay();
      clearKeywordMuter(doc, mediaGuard);
      clearZappedStyles(doc);
      restoreAllPlaceholders(doc, mediaGuard);
      mediaGuard.releaseAll();
      clearAllCounted(doc);

      const pausedState: EffectiveState = {
        ...nextRawState,
        isPaused: true,
        visualModifiers: {
          stopAutoplay: false,
          blurThumbnails: false,
          grayscaleMode: false,
        },
        defaultRedirects: {},
        rules: createAllOffPlatformRules(),
        keywords: [],
        zapped: [],
      };

      if (currentState) {
        const prevRules = currentState.rules[adapter.platform];
        for (const [ruleKey, enabled] of Object.entries(prevRules)) {
          if (enabled) {
            releaseNonPlaceholderRule(ruleKey);
            adapter.onRuleDisabled?.({
              doc,
              ruleKey,
              releaseMedia: (root) => mediaGuard.releaseMediaInContainer(root),
            });
          }
        }
      }

      currentExemptRules = new Set();
      lastKeywordsSignature = '';
      currentState = pausedState;
      cssManager.applyState(pausedState);
      adapter.onStateApplied?.({ doc, win, state: pausedState });
      visualModifiers.apply(pausedState.visualModifiers);
      spaRouter.updateState(pausedState);
      return;
    }

    // Reset forced broadcast lock if limits are lifted in settings
    const limitEntry = nextRawState.limits[adapter.platform];
    if (
      limitForcedMinutes !== null &&
      (!limitEntry.enabled ||
        limitEntry.usedSecondsToday < limitEntry.dailyLimitMinutes * 60)
    ) {
      limitForcedMinutes = null;
    }

    // Apply per-channel / per-subreddit whitelist exemptions non-destructively
    const detectedIds = detectCurrentIdentifiers(adapter.platform, doc, win);
    const nextExemptRules = resolveExemptRules(
      nextRawState.whitelist,
      adapter.platform,
      detectedIds,
    );
    const baseState = applyWhitelistToState(
      nextRawState,
      adapter.platform,
      nextExemptRules,
    );

    const tempUnlock = isHostTemporarilyUnlocked(
      win.location.href,
      nextRawState.tempSiteUnlocks,
      Date.now(),
    );
    const nextState: EffectiveState = tempUnlock
      ? {
          ...baseState,
          rules: {
            ...baseState.rules,
            [adapter.platform]: {
              ...baseState.rules[adapter.platform],
              block_entire_site: false,
            },
          },
        }
      : baseState;

    const wasKeywordExempt =
      currentExemptRules.has('*') ||
      currentExemptRules.has('all') ||
      currentExemptRules.has(KEYWORD_MUTER_RULE_KEY);
    const isKeywordExempt =
      nextExemptRules.has('*') ||
      nextExemptRules.has('all') ||
      nextExemptRules.has(KEYWORD_MUTER_RULE_KEY);
    const nextKeywordsSignature = JSON.stringify(
      nextState.keywords
        .filter((k) => k.enabled)
        .map((k) => [k.id, k.pattern, k.isRegex, k.platforms]),
    );
    if (
      (lastKeywordsSignature && lastKeywordsSignature !== nextKeywordsSignature) ||
      (!wasKeywordExempt && isKeywordExempt)
    ) {
      clearKeywordMuter(doc, mediaGuard);
    }
    lastKeywordsSignature = nextKeywordsSignature;
    currentExemptRules = nextExemptRules;

    // Restore placeholders & release media for any rule toggled OFF live
    let siteBlockDisabled = false;
    if (currentState) {
      const prevRules = currentState.rules[adapter.platform];
      const nextRules = nextState.rules[adapter.platform];
      const allKeys = new Set([
        ...Object.keys(prevRules),
        ...Object.keys(nextRules),
      ]);
      for (const ruleKey of allKeys) {
        if (prevRules[ruleKey] === true && nextRules[ruleKey] !== true) {
          restorePlaceholdersByRule(ruleKey, doc, mediaGuard);
          releaseNonPlaceholderRule(ruleKey);
          clearCountedByRule(ruleKey, doc);
          if (ruleKey === 'block_entire_site') {
            mediaGuard.releaseAll();
            siteBlockDisabled = true;
          }
          adapter.onRuleDisabled?.({
            doc,
            ruleKey,
            releaseMedia: (root) => mediaGuard.releaseMediaInContainer(root),
          });
        }
      }
    }

    currentState = nextState;

    // 1. Synchronous CSS class / attribute toggle on <html>
    cssManager.applyState(nextState);

    const siteBlocked = isSiteBlocked(nextState);
    if (siteBlocked) {
      mediaGuard.silenceMediaInContainer(doc);
    } else if (siteBlockDisabled) {
      for (const el of doc.querySelectorAll('[data-fl-placeholder-host="true"]')) {
        mediaGuard.silenceMediaInContainer(el);
      }
    }

    // 2. Sync adapter route/state attributes
    adapter.onStateApplied?.({ doc, win, state: nextState });

    // 3. Sync cross-platform visual & playback modifiers
    visualModifiers.apply(nextState.visualModifiers);

    // 4. Sync user-zapped element stylesheet
    applyZappedElements({
      platform: adapter.platform,
      hostname: win.location.hostname,
      zapped: nextState.zapped,
      doc,
      mediaGuard,
      recordHidden: (contentType, count = 1) => {
        analyticsBuffer.record({
          platform: adapter.platform,
          contentType,
          count,
        });
      },
    });

    // 5. Re-evaluate active route against updated redirect rules (skip while site is blanked)
    spaRouter.updateState(
      siteBlocked
        ? {
            ...nextState,
            defaultRedirects: {},
            rules: createAllOffPlatformRules(),
          }
        : nextState,
    );

    // 6. Sync Shadow DOM guardrail overlays
    syncOverlays(nextRawState);

    // 7. Trigger batched DOM scan for newly enabled rules
    observer.triggerFullScan();
  }

  async function refreshStateFromStorage(): Promise<void> {
    if (destroyed) return;
    const requestEpoch = stateEpoch;
    try {
      const state = await store.getEffectiveState();
      if (destroyed || stateEpoch !== requestEpoch) return;
      applyState(state);
    } catch {
      // Ignore storage read errors if context was invalidated.
    }
  }

  async function fetchInitialState(): Promise<EffectiveState | null> {
    try {
      const response = await sendRequest('GET_EFFECTIVE_STATE', {
        platform: adapter.platform,
      });
      if (response.ok) {
        return response.data;
      }
    } catch {
      // Fall back to direct storage read when background handler is absent.
    }
    try {
      return await store.getEffectiveState();
    } catch {
      return null;
    }
  }

  function handleLocationChange(): void {
    if (destroyed) return;
    adapter.syncRoute?.({ doc, win });
    if (rawState) {
      applyState(rawState);
    }
    spaRouter.checkCurrentRoute();
    observer.rescope();
  }

  async function start(): Promise<void> {
    if (started || destroyed) return;
    started = true;

    // Synchronous zero-FOUC bootstrap before awaiting storage/messaging
    cssManager.ensureBaseStyles();
    cssManager.injectSiteCss(adapter.staticCss);
    adapter.syncRoute?.({ doc, win });
    cssManager.hydrateFromSessionCache();

    mediaGuard.start();
    visualModifiers.start();
    spaRouter.start();
    observer.registerProcessor('site-targets', processDomTargets);
    observer.start();
    analyticsBuffer.start();
    zapper.startShortcutListener();

    // Live update channel 1: runtime broadcast events from Background
    unsubBroadcast = onBroadcastEvent(
      'STATE_UPDATED',
      ({ effectiveState }) => {
        applyState(effectiveState);
      },
    );

    unsubZapperBroadcast = onBroadcastEvent(
      'TOGGLE_ZAPPER_OVERLAY',
      ({ active }) => {
        if (active) {
          zapper.activate();
        } else {
          zapper.deactivate();
        }
      },
    );

    unsubLimitBroadcast = onBroadcastEvent(
      'DAILY_LIMIT_REACHED',
      ({ platform, limitMinutes }) => {
        if (platform !== adapter.platform || destroyed) return;
        limitForcedMinutes = limitMinutes;
        if (rawState?.isPaused === true) return;
        if (rawState) {
          syncOverlays(rawState);
        } else {
          mediaGuard.silenceMediaInContainer(doc);
        }
      },
    );

    // Lightweight page-context & selector-test responder for Popup / Options
    pageContextListener = (message, sender, sendResponse) => {
      if (
        sender.id !== undefined &&
        browser.runtime?.id !== undefined &&
        sender.id !== browser.runtime.id
      ) {
        return undefined;
      }
      if (typeof message === 'object' && message !== null && 'kind' in message) {
        const msg = message as { kind?: unknown; cssSelector?: unknown };
        if (msg.kind === 'FL_PAGE_CONTEXT_REQUEST') {
          const identifiers = detectCurrentIdentifiers(adapter.platform, doc, win);
          const primary = pickPrimaryPageIdentity(adapter.platform, identifiers);
          sendResponse({
            platform: adapter.platform,
            identifiers,
            primary,
          });
        } else if (
          msg.kind === 'FL_HIGHLIGHT_SELECTOR' &&
          typeof msg.cssSelector === 'string'
        ) {
          sendResponse(highlightSelectorTemporarily(msg.cssSelector, doc));
        }
      }
      return undefined;
    };
    browser.runtime.onMessage.addListener(pageContextListener);

    // Live update channel 2: direct storage.local changes (ignore analytics & limits ticks unless limit overlay is active)
    storageChangedListener = (changes, areaName) => {
      if (areaName !== 'local' || destroyed) return;
      const changedKeys = Object.keys(changes);
      const hasRelevantChange = changedKeys.some(
        (key) =>
          key === BG_SITE_UNLOCKS_KEY ||
          key === BG_POMODORO_STATE_KEY ||
          (key.startsWith('fl:') &&
            (!IGNORED_STORAGE_KEYS.has(key) ||
              (key === STORAGE_KEYS.LIMITS && limitOverlay !== null))),
      );
      if (!hasRelevantChange) return;
      void refreshStateFromStorage();
    };
    browser.storage.onChanged.addListener(storageChangedListener);

    const startEpoch = stateEpoch;
    const initialState = await fetchInitialState();
    if (destroyed || initialState === null || stateEpoch !== startEpoch) {
      return;
    }
    applyState(initialState);
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;

    if (unsubBroadcast) {
      unsubBroadcast();
      unsubBroadcast = null;
    }
    if (unsubZapperBroadcast) {
      unsubZapperBroadcast();
      unsubZapperBroadcast = null;
    }
    if (unsubLimitBroadcast) {
      unsubLimitBroadcast();
      unsubLimitBroadcast = null;
    }
    if (pageContextListener) {
      browser.runtime.onMessage.removeListener(pageContextListener);
      pageContextListener = null;
    }
    if (storageChangedListener) {
      browser.storage.onChanged.removeListener(storageChangedListener);
      storageChangedListener = null;
    }

    zapper.destroy();
    unmountIntentionality();
    unmountLimitOverlay();
    unmountSiteBlockedOverlay();
    observer.stop();
    spaRouter.stop();
    visualModifiers.destroy();
    mediaGuard.stop();
    analyticsBuffer.stop();
    clearZappedStyles(doc);
    clearKeywordMuter(doc, mediaGuard);
    restoreAllPlaceholders(doc, mediaGuard);
    mediaGuard.releaseAll();
    clearAllCounted(doc);
    adapter.onCleanup?.({ doc });
    cssManager.destroy();
    rawState = null;
    currentState = null;
  }

  return {
    start,
    applyState,
    handleLocationChange,
    destroy,
    getState: () => currentState,
    getRawState: () => rawState,
    zapper,
  };
}

export type ContentEngine = ReturnType<typeof createContentEngine>;
