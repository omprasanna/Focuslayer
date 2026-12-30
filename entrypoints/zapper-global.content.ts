import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { createMediaGuard } from '../src/engine/mediaGuard.ts';
import {
  applyZappedElements,
  clearZappedStyles,
  createElementZapper,
  highlightSelectorTemporarily,
} from '../src/engine/zapper.ts';
import { STORAGE_KEYS } from '../src/types/storage.ts';
import type {
  GlobalSettings,
  PomodoroRuntimeState,
  ZappedElement,
} from '../src/types/index.ts';

const BG_POMODORO_STATE_KEY = 'fl_bg:pomodoro';

function computeEffectivePaused(
  settings: GlobalSettings | undefined,
  pomodoro: PomodoroRuntimeState | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (settings?.isPaused === true) return true;
  if (
    settings?.pomodoro?.pauseBlockingOnBreak === true &&
    pomodoro?.status === 'RUNNING' &&
    (pomodoro.phase === 'SHORT_BREAK' || pomodoro.phase === 'LONG_BREAK') &&
    (pomodoro.endsAt === null || pomodoro.endsAt > nowMs)
  ) {
    return true;
  }
  return false;
}

const BUILT_IN_SOCIAL_HOSTS: readonly string[] = [
  'youtube.com',
  'facebook.com',
  'instagram.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  'linkedin.com',
  'tiktok.com',
];

function normalizeHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^www\./, '');
}

function isBuiltInSocialHost(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return false;
  return BUILT_IN_SOCIAL_HOSTS.some(
    (entry) => host === entry || host.endsWith(`.${entry}`),
  );
}

function hasActiveRuleForHost(
  zapped: readonly ZappedElement[],
  hostname: string,
): boolean {
  const host = hostname.trim().toLowerCase();
  const bareHost = normalizeHost(host);
  return zapped.some((entry) => {
    if (!entry.enabled || entry.platform !== 'web') return false;
    const entryHost = entry.hostname.trim().toLowerCase();
    const bareEntry = normalizeHost(entryHost);
    return (
      entryHost === host ||
      bareEntry === bareHost ||
      host.endsWith(`.${bareEntry}`)
    );
  });
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  main(ctx) {
    // Built-in social platforms are already handled by entrypoints/content/index.ts.
    if (isBuiltInSocialHost(window.location.hostname)) return;

    const hostname = window.location.hostname;
    const mediaGuard = createMediaGuard({ doc: document });
    let cachedZapped: ZappedElement[] = [];
    let cachedSettings: GlobalSettings | undefined;
    let cachedPomodoro: PomodoroRuntimeState | undefined;
    let isPaused = false;
    let destroyed = false;
    let observer: MutationObserver | null = null;
    let rafId: number | null = null;

    function syncObserver(): void {
      const shouldObserve =
        !destroyed && !isPaused && hasActiveRuleForHost(cachedZapped, hostname);
      if (shouldObserve && !observer && document.documentElement) {
        observer = new MutationObserver(() => {
          if (destroyed || isPaused || rafId !== null) return;
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            if (destroyed || isPaused) return;
            applyZappedElements({
              platform: 'web',
              hostname,
              zapped: cachedZapped,
              doc: document,
              mediaGuard,
            });
          });
        });
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
      } else if (!shouldObserve && observer) {
        observer.disconnect();
        observer = null;
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      }
    }

    function applyCurrent(): void {
      if (destroyed) return;
      if (isPaused) {
        clearZappedStyles(document);
        syncObserver();
        return;
      }
      applyZappedElements({
        platform: 'web',
        hostname,
        zapped: cachedZapped,
        doc: document,
        mediaGuard,
      });
      syncObserver();
    }

    const zapper = createElementZapper({
      platform: 'web',
      hostname,
      doc: document,
      win: window,
      mediaGuard,
      getZapped: () => cachedZapped,
      onZappedChange: (entries) => {
        cachedZapped = entries;
        syncObserver();
      },
    });
    zapper.startShortcutListener();

    async function hydrate(): Promise<void> {
      try {
        const raw = await browser.storage.local.get([
          STORAGE_KEYS.ZAPPED,
          STORAGE_KEYS.SETTINGS,
          BG_POMODORO_STATE_KEY,
        ]);
        if (destroyed) return;
        cachedZapped = Array.isArray(raw[STORAGE_KEYS.ZAPPED])
          ? (raw[STORAGE_KEYS.ZAPPED] as ZappedElement[])
          : [];
        cachedSettings = raw[STORAGE_KEYS.SETTINGS] as
          | GlobalSettings
          | undefined;
        cachedPomodoro = raw[BG_POMODORO_STATE_KEY] as
          | PomodoroRuntimeState
          | undefined;
        isPaused = computeEffectivePaused(cachedSettings, cachedPomodoro);
        applyCurrent();
      } catch {
        // Ignore transient storage errors during early document_start.
      }
    }

    const onDomReady = () => {
      if (!destroyed) {
        applyCurrent();
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onDomReady);
    }

    const onStorageChanged = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string,
    ) => {
      if (areaName !== 'local' || destroyed) return;
      let dirty = false;
      if (STORAGE_KEYS.ZAPPED in changes) {
        const nextZapped = changes[STORAGE_KEYS.ZAPPED]?.newValue;
        cachedZapped = Array.isArray(nextZapped)
          ? (nextZapped as ZappedElement[])
          : [];
        dirty = true;
      }
      if (STORAGE_KEYS.SETTINGS in changes) {
        cachedSettings = changes[STORAGE_KEYS.SETTINGS]?.newValue as
          | GlobalSettings
          | undefined;
        const nextPaused = computeEffectivePaused(
          cachedSettings,
          cachedPomodoro,
        );
        if (nextPaused !== isPaused) {
          isPaused = nextPaused;
          dirty = true;
        }
      }
      if (BG_POMODORO_STATE_KEY in changes) {
        cachedPomodoro = changes[BG_POMODORO_STATE_KEY]?.newValue as
          | PomodoroRuntimeState
          | undefined;
        const nextPaused = computeEffectivePaused(
          cachedSettings,
          cachedPomodoro,
        );
        if (nextPaused !== isPaused) {
          isPaused = nextPaused;
          dirty = true;
        }
      }
      if (dirty) {
        applyCurrent();
      }
    };
    browser.storage.onChanged.addListener(onStorageChanged);

    const onMessage = (
      message: unknown,
      sender: { id?: string },
      sendResponse: (resp: unknown) => void,
    ) => {
      if (destroyed) return undefined;
      if (
        sender.id !== undefined &&
        browser.runtime?.id !== undefined &&
        sender.id !== browser.runtime.id
      ) {
        return undefined;
      }
      if (
        typeof message === 'object' &&
        message !== null &&
        'kind' in message
      ) {
        const msg = message as {
          kind?: unknown;
          type?: unknown;
          payload?: unknown;
          cssSelector?: unknown;
        };
        if (
          msg.kind === 'FL_EVENT' &&
          msg.type === 'STATE_UPDATED' &&
          typeof msg.payload === 'object' &&
          msg.payload !== null &&
          'effectiveState' in msg.payload
        ) {
          const eff = (msg.payload as { effectiveState?: { isPaused?: unknown } })
            .effectiveState;
          if (typeof eff?.isPaused === 'boolean' && eff.isPaused !== isPaused) {
            isPaused = eff.isPaused;
            applyCurrent();
          }
          return undefined;
        }
        if (
          msg.kind === 'FL_EVENT' &&
          msg.type === 'TOGGLE_ZAPPER_OVERLAY' &&
          typeof msg.payload === 'object' &&
          msg.payload !== null &&
          'active' in msg.payload
        ) {
          const active = (msg.payload as { active?: unknown }).active === true;
          if (active) {
            zapper.activate();
          } else {
            zapper.deactivate();
          }
          return undefined;
        }
        if (
          msg.kind === 'FL_HIGHLIGHT_SELECTOR' &&
          typeof msg.cssSelector === 'string'
        ) {
          sendResponse(highlightSelectorTemporarily(msg.cssSelector, document));
          return true;
        }
      }
      return undefined;
    };
    browser.runtime.onMessage.addListener(onMessage);

    ctx.onInvalidated(() => {
      destroyed = true;
      document.removeEventListener('DOMContentLoaded', onDomReady);
      browser.storage.onChanged.removeListener(onStorageChanged);
      browser.runtime.onMessage.removeListener(onMessage);
      observer?.disconnect();
      observer = null;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      clearZappedStyles(document);
      zapper.destroy();
    });

    void hydrate();
  },
});
