// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.youtube.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAllOffPlatformRules } from '../../storage/switchRegistry.ts';
import type { EffectiveState } from '../../types/index.ts';
import { createSpaRouter, type BlockedRedirectEvent } from '../spaRouter.ts';

function makeState(redirectEnabled: boolean, target = '/feed/subscriptions'): EffectiveState {
  const rules = createAllOffPlatformRules();
  rules.youtube['redirect_shorts_to_watch'] = redirectEnabled;
  return {
    activeMode: 'USER',
    activeProfileId: 'user-mode',
    effectiveProfileId: 'user-mode',
    activeScheduleName: null,
    visualModifiers: {
      stopAutoplay: false,
      blurThumbnails: false,
      grayscaleMode: false,
    },
    defaultRedirects: { youtube: target },
    rules,
    keywords: [],
    whitelist: [],
    zapped: [],
    limits: {
      youtube: { platform: 'youtube', dailyLimitMinutes: 30, enabled: false, usedSecondsToday: 0, lastResetDate: '2026-12-20' },
      facebook: { platform: 'facebook', dailyLimitMinutes: 30, enabled: false, usedSecondsToday: 0, lastResetDate: '2026-12-20' },
      instagram: { platform: 'instagram', dailyLimitMinutes: 30, enabled: false, usedSecondsToday: 0, lastResetDate: '2026-12-20' },
      x: { platform: 'x', dailyLimitMinutes: 30, enabled: false, usedSecondsToday: 0, lastResetDate: '2026-12-20' },
      reddit: { platform: 'reddit', dailyLimitMinutes: 30, enabled: false, usedSecondsToday: 0, lastResetDate: '2026-12-20' },
      linkedin: { platform: 'linkedin', dailyLimitMinutes: 30, enabled: false, usedSecondsToday: 0, lastResetDate: '2026-12-20' },
      tiktok: { platform: 'tiktok', dailyLimitMinutes: 30, enabled: false, usedSecondsToday: 0, lastResetDate: '2026-12-20' },
    },
    intentionality: {
      enabled: false,
      delaySeconds: 3,
      platforms: [],
      quickIntents: [],
    },
    isFrictionLocked: false,
    unlockedUntil: null,
  };
}

describe('spaRouter', () => {
  const originalPushState = window.history.pushState;
  const originalReplaceState = window.history.replaceState;

  beforeEach(() => {
    window.history.replaceState(null, '', 'https://www.youtube.com/');
  });

  afterEach(() => {
    window.history.pushState = originalPushState;
    window.history.replaceState = originalReplaceState;
  });

  it('redirects blocked initial loads and emits BLOCKED_REDIRECT', () => {
    window.history.replaceState(null, '', 'https://www.youtube.com/shorts/abc123');
    const navigate = vi.fn();
    const emitted: BlockedRedirectEvent[] = [];

    const router = createSpaRouter({
      platform: 'youtube',
      routes: [
        {
          ruleKey: 'redirect_shorts_to_watch',
          pattern: /^\/shorts(\/|$)/,
          defaultTarget: '/feed/subscriptions',
          contentType: 'redirect',
        },
      ],
      navigate,
      onBlockedRedirect: (event) => emitted.push(event),
    });

    router.start();
    router.updateState(makeState(true));

    expect(navigate).toHaveBeenCalledWith(
      'https://www.youtube.com/feed/subscriptions',
    );
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      type: 'BLOCKED_REDIRECT',
      platform: 'youtube',
      ruleKey: 'redirect_shorts_to_watch',
      contentType: 'redirect',
    });

    router.stop();
    expect(window.history.pushState).toBe(originalPushState);
    expect(window.history.replaceState).toBe(originalReplaceState);
  });

  it('intercepts pushState, replaceState, and popstate SPA navigations', () => {
    const navigate = vi.fn();
    const router = createSpaRouter({
      platform: 'youtube',
      routes: [
        {
          ruleKey: 'redirect_shorts_to_watch',
          pattern: /^\/shorts(\/|$)/,
          defaultTarget: '/feed/subscriptions',
        },
      ],
      navigate,
    });

    router.start();
    router.updateState(makeState(true));

    window.history.pushState(null, '', '/shorts/one');
    expect(navigate).toHaveBeenCalledTimes(1);

    window.history.replaceState(null, '', '/shorts/two');
    expect(navigate).toHaveBeenCalledTimes(2);

    // Navigating to a non-blocked route clears dedupe so returning redirects again
    originalReplaceState.call(window.history, null, '', '/feed/subscriptions');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(navigate).toHaveBeenCalledTimes(2);

    originalReplaceState.call(window.history, null, '', '/shorts/two');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(navigate).toHaveBeenCalledTimes(3);

    // Disabled rule produces no redirect
    router.updateState(makeState(false));
    window.history.pushState(null, '', '/shorts/allowed');
    expect(navigate).toHaveBeenCalledTimes(3);

    router.stop();
  });

  it('deduplicates repeated checks on the same blocked URL and cancels Navigation API events', () => {
    const navigate = vi.fn();
    const emitted: BlockedRedirectEvent[] = [];
    const navListeners = new Map<string, EventListener>();
    const fakeNav = {
      addEventListener: (type: string, listener: EventListener) => {
        navListeners.set(type, listener);
      },
      removeEventListener: (type: string) => {
        navListeners.delete(type);
      },
    };
    const origNav = (window as unknown as { navigation?: unknown }).navigation;
    Object.defineProperty(window, 'navigation', {
      configurable: true,
      value: fakeNav,
    });

    try {
      window.history.replaceState(null, '', 'https://www.youtube.com/shorts/dup');
      const router = createSpaRouter({
        platform: 'youtube',
        routes: [
          {
            ruleKey: 'redirect_shorts_to_watch',
            pattern: /^\/shorts(\/|$)/,
            defaultTarget: '/feed/subscriptions',
          },
        ],
        navigate,
        onBlockedRedirect: (event) => emitted.push(event),
      });

      router.start();
      router.updateState(makeState(true));

      // Duplicate popstate / checkCurrentRoute within dedupe window
      router.checkCurrentRoute();
      window.dispatchEvent(new PopStateEvent('popstate'));

      const navEvent = new Event('navigate', { cancelable: true });
      Object.defineProperty(navEvent, 'destination', {
        value: { url: 'https://www.youtube.com/shorts/dup' },
      });
      navListeners.get('navigate')?.(navEvent);

      expect(navigate).toHaveBeenCalledTimes(1);
      expect(emitted).toHaveLength(1);
      expect(navEvent.defaultPrevented).toBe(false);

      // Cancelable navigate event to a new blocked URL must be prevented
      const newNavEvent = new Event('navigate', { cancelable: true });
      Object.defineProperty(newNavEvent, 'destination', {
        value: { url: 'https://www.youtube.com/shorts/new-one' },
      });
      navListeners.get('navigate')?.(newNavEvent);

      expect(newNavEvent.defaultPrevented).toBe(true);
      expect(navigate).toHaveBeenCalledTimes(2);
      expect(emitted).toHaveLength(2);

      router.stop();
    } finally {
      Object.defineProperty(window, 'navigation', {
        configurable: true,
        value: origNav,
      });
    }
  });

  it('prevents redirect loops when target itself matches a blocked route', () => {
    window.history.replaceState(null, '', 'https://www.youtube.com/shorts/loop');
    const navigate = vi.fn();
    const router = createSpaRouter({
      platform: 'youtube',
      routes: [
        {
          ruleKey: 'redirect_shorts_to_watch',
          pattern: /^\/shorts(\/|$)/,
          defaultTarget: '/shorts/home',
        },
      ],
      navigate,
    });

    router.start();
    router.updateState(makeState(true, '/shorts/home'));

    expect(navigate).not.toHaveBeenCalled();
    router.stop();
  });
});
