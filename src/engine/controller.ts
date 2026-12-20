import { browser, type Browser } from 'wxt/browser';
import { onBroadcastEvent, sendRequest } from '../messaging/bus.ts';
import type { SiteAdapter } from '../sites/types.ts';
import {
  storageStore as defaultStorageStore,
  type StorageStore,
} from '../storage/store.ts';
import { resolveRuleValue } from '../storage/switchRegistry.ts';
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
import { createMediaGuard } from './mediaGuard.ts';
import { createScopedObserver, yieldToMain } from './observer.ts';
import {
  PLACEHOLDER_HOST_ATTR,
  collapseWithPlaceholder,
  restoreAllPlaceholders,
  restorePlaceholdersByRule,
} from './placeholder.ts';
import { createSpaRouter, type BlockedRedirectEvent } from './spaRouter.ts';
import { createVisualModifiersController } from './visualModifiers.ts';

const IGNORED_STORAGE_KEYS = new Set<string>([
  STORAGE_KEYS.ANALYTICS,
  STORAGE_KEYS.LIMITS,
]);
const ELEMENT_CHUNK_BUDGET_MS = 50;

export interface ContentEngineOptions {
  adapter: SiteAdapter;
  doc?: Document;
  win?: Window;
  sessionStorage?: Storage | null;
  storageStore?: StorageStore;
  throttleMs?: number;
  navigate?: (targetUrl: string) => void;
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

  let currentState: EffectiveState | null = null;
  let stateEpoch = 0;
  let started = false;
  let destroyed = false;
  let unsubBroadcast: (() => void) | null = null;
  let storageChangedListener:
    | ((
        changes: Record<string, Browser.storage.StorageChange>,
        areaName: string,
      ) => void)
    | null = null;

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
    if (!stateSnapshot || destroyed) return;

    const activeHiddenSelectors: string[] = [];
    let deadline = performance.now() + ELEMENT_CHUNK_BUDGET_MS;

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

  function applyState(nextState: EffectiveState): void {
    if (destroyed) return;
    stateEpoch += 1;

    // Restore placeholders & release media for any rule toggled OFF live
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
          adapter.onRuleDisabled?.({ doc, ruleKey });
        }
      }
    }

    currentState = nextState;

    // 1. Synchronous CSS class / attribute toggle on <html>
    cssManager.applyState(nextState);

    // 2. Sync adapter route/state attributes
    adapter.onStateApplied?.({ doc, win, state: nextState });

    // 3. Sync cross-platform visual & playback modifiers
    visualModifiers.apply(nextState.visualModifiers);

    // 4. Re-evaluate active route against updated redirect rules
    spaRouter.updateState(nextState);

    // 5. Trigger batched DOM scan for newly enabled rules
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
    if (currentState) {
      adapter.onStateApplied?.({ doc, win, state: currentState });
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

    // Live update channel 1: runtime broadcast events from Background
    unsubBroadcast = onBroadcastEvent(
      'STATE_UPDATED',
      ({ effectiveState }) => {
        applyState(effectiveState);
      },
    );

    // Live update channel 2: direct storage.local changes (ignoring analytics & limits ticks)
    storageChangedListener = (changes, areaName) => {
      if (areaName !== 'local' || destroyed) return;
      const changedKeys = Object.keys(changes);
      const hasRelevantChange = changedKeys.some(
        (key) => key.startsWith('fl:') && !IGNORED_STORAGE_KEYS.has(key),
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
    if (storageChangedListener) {
      browser.storage.onChanged.removeListener(storageChangedListener);
      storageChangedListener = null;
    }

    observer.stop();
    spaRouter.stop();
    visualModifiers.destroy();
    mediaGuard.stop();
    analyticsBuffer.stop();
    restoreAllPlaceholders(doc, mediaGuard);
    mediaGuard.releaseAll();
    clearAllCounted(doc);
    adapter.onCleanup?.({ doc });
    cssManager.destroy();
    currentState = null;
  }

  return {
    start,
    applyState,
    handleLocationChange,
    destroy,
    getState: () => currentState,
  };
}

export type ContentEngine = ReturnType<typeof createContentEngine>;
