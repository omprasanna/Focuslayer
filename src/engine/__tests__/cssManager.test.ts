// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { createAllOffPlatformRules } from '../../storage/switchRegistry.ts';
import type { EffectiveState } from '../../types/index.ts';
import { ENGINE_STYLES_ID, createCssManager } from '../cssManager.ts';

function makeState(overrides?: Partial<EffectiveState>): EffectiveState {
  const rules = createAllOffPlatformRules();
  return {
    activeMode: 'USER',
    activeProfileId: 'default',
    effectiveProfileId: 'default',
    activeScheduleName: null,
    visualModifiers: {
      stopAutoplay: false,
      blurThumbnails: false,
      grayscaleMode: false,
    },
    defaultRedirects: {},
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
    ...overrides,
  };
}

describe('cssManager', () => {
  beforeEach(() => {
    document.documentElement.className = '';
    for (const attr of [...document.documentElement.attributes]) {
      if (attr.name.startsWith('data-fl-') || attr.name.startsWith('data-fl')) {
        document.documentElement.removeAttribute(attr.name);
      }
    }
    document.head.innerHTML = '';
    if ('adoptedStyleSheets' in document && Array.isArray(document.adoptedStyleSheets)) {
      document.adoptedStyleSheets = [];
    }
    sessionStorage.clear();
  });

  it('synchronously toggles data-fl-* attributes and classes on <html>', () => {
    const manager = createCssManager({ platform: 'youtube' });
    const state = makeState({
      activeMode: 'CREATOR',
      visualModifiers: {
        stopAutoplay: true,
        blurThumbnails: false,
        grayscaleMode: true,
      },
    });
    state.rules.youtube['hide_shorts_home'] = true;

    manager.applyState(state);

    const html = document.documentElement;
    expect(html.getAttribute('data-fl-active')).toBe('true');
    expect(html.getAttribute('data-fl-platform')).toBe('youtube');
    expect(html.getAttribute('data-fl-mode')).toBe('creator');
    expect(html.hasAttribute('data-fl-youtube-hide-shorts-home')).toBe(true);
    expect(html.classList.contains('fl-youtube-hide-shorts-home')).toBe(true);
    expect(html.hasAttribute('data-fl-global-grayscale-mode')).toBe(true);
    expect(html.hasAttribute('data-fl-global-blur-thumbnails')).toBe(false);

    // Toggle OFF live
    const offState = makeState();
    manager.applyState(offState);
    expect(html.getAttribute('data-fl-mode')).toBe('user');
    expect(html.hasAttribute('data-fl-youtube-hide-shorts-home')).toBe(false);
    expect(html.classList.contains('fl-youtube-hide-shorts-home')).toBe(false);
    expect(html.hasAttribute('data-fl-global-grayscale-mode')).toBe(false);
  });

  it('hydrates cached state synchronously from sessionStorage for zero-FOUC', () => {
    const first = createCssManager({ platform: 'youtube' });
    const state = makeState();
    state.rules.youtube['hide_comments'] = true;
    first.applyState(state);
    first.clear();

    expect(
      document.documentElement.hasAttribute('data-fl-youtube-hide-comments'),
    ).toBe(false);

    const second = createCssManager({ platform: 'youtube' });
    expect(second.hydrateFromSessionCache()).toBe(true);
    expect(
      document.documentElement.hasAttribute('data-fl-youtube-hide-comments'),
    ).toBe(true);
  });

  it('injects base and site stylesheets idempotently and removes them on destroy', () => {
    const manager = createCssManager({
      platform: 'youtube',
      siteCss: 'html[data-fl-youtube-hide-comments] #comments { display: none; }',
    });

    manager.ensureBaseStyles();
    manager.ensureBaseStyles();
    manager.injectSiteCss();
    manager.injectSiteCss();

    expect(document.querySelectorAll(`#${ENGINE_STYLES_ID}`).length).toBe(1);
    expect(document.querySelectorAll('#focuslayer-site-youtube').length).toBe(1);

    manager.destroy();
    expect(document.getElementById(ENGINE_STYLES_ID)).toBeNull();
    expect(document.getElementById('focuslayer-site-youtube')).toBeNull();
  });

  it('self-heals removed <style> elements and stripped data-fl-* attributes on applyState', () => {
    const manager = createCssManager({
      platform: 'linkedin',
      siteCss: 'html[data-fl-linkedin-hide-news-feed] [data-testid="mainFeed"] { display: none; }',
    });
    const state = makeState();
    state.rules.linkedin['hide_news_feed'] = true;

    manager.applyState(state);
    expect(document.getElementById(ENGINE_STYLES_ID)).not.toBeNull();
    expect(document.getElementById('focuslayer-site-linkedin')).not.toBeNull();
    expect(document.documentElement.hasAttribute('data-fl-linkedin-hide-news-feed')).toBe(true);

    // Simulate SPA hydration stripping injected styles and root attributes
    document.getElementById(ENGINE_STYLES_ID)?.remove();
    document.getElementById('focuslayer-site-linkedin')?.remove();
    document.documentElement.removeAttribute('data-fl-linkedin-hide-news-feed');
    document.documentElement.classList.remove('fl-linkedin-hide-news-feed');
    document.documentElement.removeAttribute('data-fl-active');

    manager.applyState(state);
    expect(document.getElementById(ENGINE_STYLES_ID)).not.toBeNull();
    expect(document.getElementById('focuslayer-site-linkedin')).not.toBeNull();
    expect(document.documentElement.getAttribute('data-fl-active')).toBe('true');
    expect(document.documentElement.hasAttribute('data-fl-linkedin-hide-news-feed')).toBe(true);
    expect(document.documentElement.classList.contains('fl-linkedin-hide-news-feed')).toBe(true);
  });

  it('sets data-fl-block-entire-site="true" on <html> and hydrates from sessionStorage for zero-FOUC', () => {
    const first = createCssManager({ platform: 'facebook' });
    const state = makeState();
    state.rules.facebook['block_entire_site'] = true;
    first.applyState(state);

    expect(document.documentElement.getAttribute('data-fl-block-entire-site')).toBe('true');
    expect(document.documentElement.hasAttribute('data-fl-facebook-block-entire-site')).toBe(true);

    // Clear and re-hydrate synchronously from sessionStorage cache
    first.clear();
    expect(document.documentElement.hasAttribute('data-fl-block-entire-site')).toBe(false);

    const second = createCssManager({ platform: 'facebook' });
    expect(second.hydrateFromSessionCache()).toBe(true);
    expect(document.documentElement.getAttribute('data-fl-block-entire-site')).toBe('true');

    // Turning OFF removes the blank-screen attribute
    second.applyState(makeState());
    expect(document.documentElement.hasAttribute('data-fl-block-entire-site')).toBe(false);
  });

  it('delivers base and site stylesheets via adoptedStyleSheets and removes them on destroy', () => {
    expect(Array.isArray(document.adoptedStyleSheets)).toBe(true);
    const siteCss = 'html[data-fl-x-hide-trending] [data-testid="trend"] { display: none !important; }';
    const manager = createCssManager({
      platform: 'x',
      siteCss,
    });

    const state = makeState();
    state.rules.x['hide_trending'] = true;
    manager.applyState(state);

    expect(document.adoptedStyleSheets.length).toBe(2);
    // Re-applying same state must not duplicate adopted sheets
    manager.applyState(state);
    expect(document.adoptedStyleSheets.length).toBe(2);

    manager.destroy();
    expect(document.adoptedStyleSheets.length).toBe(0);
  });
});
