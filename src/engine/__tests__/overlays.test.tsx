// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.youtube.com/" }
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountIntentionalityOverlay } from '../overlays/IntentionalityOverlay.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { mountLimitBlockedOverlay } from '../overlays/LimitBlockedOverlay.tsx';
import { mountSiteBlockedOverlay } from '../overlays/SiteBlockedOverlay.tsx';
import {
  INTENTIONALITY_HOST_NAME,
  LIMIT_OVERLAY_HOST_NAME,
  SITE_BLOCKED_OVERLAY_HOST_NAME,
} from '../overlays/shadowMount.ts';
import { createDefaultBlockedPageAppearance } from '../../storage/defaults.ts';

async function flushReact(ms = 0): Promise<void> {
  await act(async () => {
    if (ms > 0) {
      vi.advanceTimersByTime(ms);
    }
    await Promise.resolve();
  });
}

describe('Shadow DOM overlays', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('mounts IntentionalityOverlay in Shadow Root, locks buttons for pause countdown, and handles intents + break pill', async () => {
    const onSelectIntent = vi.fn();
    const onContinueAnyway = vi.fn();
    const onLeaveSite = vi.fn();
    const onBreakExpired = vi.fn();

    let ui!: ReturnType<typeof mountIntentionalityOverlay>;
    await act(async () => {
      ui = mountIntentionalityOverlay({
        platform: 'youtube',
        hostname: 'www.youtube.com',
        delaySeconds: 3,
        dailyLimit: {
          platform: 'youtube',
          dailyLimitMinutes: 30,
          enabled: true,
          usedSecondsToday: 600,
          lastResetDate: '2026-01-01',
        },
        doc: document,
        onSelectIntent,
        onContinueAnyway,
        onLeaveSite,
        onBreakExpired,
      });
    });

    const host = document.querySelector(INTENTIONALITY_HOST_NAME);
    const shadow = host?.shadowRoot;
    expect(shadow).not.toBeNull();

    const dialog = shadow!.querySelector('dialog[data-fl-intentionality-dialog="true"]') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(shadow!.textContent).toContain('Why are you opening YouTube?');
    expect(shadow!.textContent).toContain('Today: 10m / 30m');

    const continueBtn = shadow!.querySelector('[data-fl-continue-anyway="true"]') as HTMLButtonElement;
    const dmsBtn = shadow!.querySelector('[data-fl-intent-action="DMS"]') as HTMLButtonElement;
    const breakBtn = shadow!.querySelector('[data-fl-intent-action="TIMED_BREAK"]') as HTMLButtonElement;

    // Locked during the 3-second pause
    expect(continueBtn.disabled).toBe(true);
    expect(dmsBtn.disabled).toBe(true);
    expect(shadow!.querySelector('[data-fl-pause-countdown="true"]')?.textContent).toContain('3s');

    // Advance 3 seconds -> buttons unlock
    await flushReact(3000);
    expect(continueBtn.disabled).toBe(false);
    expect(dmsBtn.disabled).toBe(false);

    // Selecting 10-min break transitions to floating bottom-right break timer pill
    await act(async () => {
      breakBtn.click();
    });
    expect(onSelectIntent).toHaveBeenCalledWith('TIMED_BREAK', {
      durationMinutes: 10,
    });
    const breakPill = shadow!.querySelector('[data-fl-break-pill="true"]');
    expect(breakPill?.textContent).toContain('Break');
    expect(breakPill?.textContent).toContain('10:00');

    // Advance 600 seconds -> break expires callback fires
    await flushReact(600 * 1000);
    expect(onBreakExpired).toHaveBeenCalledTimes(1);

    await act(async () => {
      ui.remove();
    });
    expect(document.querySelector(INTENTIONALITY_HOST_NAME)).toBeNull();
  });

  it('mounts LimitBlockedOverlay with usage stats, midnight countdown, and Friction Lock indicator', async () => {
    const onCloseTab = vi.fn();
    const onOpenOptions = vi.fn();

    let ui!: ReturnType<typeof mountLimitBlockedOverlay>;
    await act(async () => {
      ui = mountLimitBlockedOverlay({
        platform: 'x',
        hostname: 'x.com',
        usedSecondsToday: 900,
        dailyLimitMinutes: 15,
        isFrictionLocked: true,
        doc: document,
        onCloseTab,
        onOpenOptions,
      });
    });

    const host = document.querySelector(LIMIT_OVERLAY_HOST_NAME);
    const shadow = host?.shadowRoot;
    expect(shadow).not.toBeNull();

    const dialog = shadow!.querySelector('dialog[data-fl-limit-dialog="true"]') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(shadow!.textContent).toContain('DAILY LIMIT REACHED · X.COM');
    expect(shadow!.querySelector('[data-fl-limit-usage="true"]')?.textContent).toContain('15m');
    expect(shadow!.querySelector('[data-fl-limit-usage="true"]')?.textContent).toContain('/ 15m');

    const progress = shadow!.querySelector('[role="progressbar"]');
    expect(progress?.getAttribute('aria-valuenow')).toBe('15');
    expect(progress?.getAttribute('aria-valuemax')).toBe('15');

    const frictionNotice = shadow!.querySelector('[data-fl-friction-notice="true"]');
    expect(frictionNotice?.textContent).toContain('Friction Lock');

    const beforeCountdown = shadow!.querySelector('[data-fl-reset-countdown="true"]')?.textContent;
    await flushReact(2000);
    const afterCountdown = shadow!.querySelector('[data-fl-reset-countdown="true"]')?.textContent;
    expect(afterCountdown).not.toBe(beforeCountdown);

    (shadow!.querySelector('[data-fl-limit-close="true"]') as HTMLButtonElement).click();
    (shadow!.querySelector('[data-fl-limit-options="true"]') as HTMLButtonElement).click();
    expect(onCloseTab).toHaveBeenCalledTimes(1);
    expect(onOpenOptions).toHaveBeenCalledTimes(1);

    await act(async () => {
      ui.remove();
    });
    expect(document.querySelector(LIMIT_OVERLAY_HOST_NAME)).toBeNull();
  });

  it('focuses the search input when SEARCH tile is clicked with an empty query, and restores break pill from initialBreakSeconds', async () => {
    const onSelectIntent = vi.fn();
    let ui!: ReturnType<typeof mountIntentionalityOverlay>;
    await act(async () => {
      ui = mountIntentionalityOverlay({
        platform: 'youtube',
        hostname: 'www.youtube.com',
        delaySeconds: 0,
        doc: document,
        onSelectIntent,
        onContinueAnyway: vi.fn(),
        onLeaveSite: vi.fn(),
      });
    });

    const shadow = document.querySelector(INTENTIONALITY_HOST_NAME)!.shadowRoot!;
    const searchTile = shadow.querySelector('[data-fl-intent-action="SEARCH"]') as HTMLButtonElement;
    const input = shadow.querySelector('input[type="search"]') as HTMLInputElement;
    const focusSpy = vi.spyOn(input, 'focus');

    await act(async () => {
      searchTile.click();
    });
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(onSelectIntent).not.toHaveBeenCalled();
    expect(shadow.querySelector('dialog[data-fl-intentionality-dialog="true"]')).not.toBeNull();

    // Submitting search form calls onSelectIntent with query URL
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'typescript');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      shadow.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onSelectIntent).toHaveBeenCalledWith('SEARCH', {
      query: 'typescript',
      targetUrl: 'https://www.youtube.com/results?search_query=typescript',
    });

    await act(async () => {
      ui.remove();
    });

    // Restoring timed break pill directly from initialBreakSeconds
    await act(async () => {
      ui = mountIntentionalityOverlay({
        platform: 'youtube',
        delaySeconds: 5,
        initialBreakSeconds: 120,
        doc: document,
        onSelectIntent: vi.fn(),
        onContinueAnyway: vi.fn(),
        onLeaveSite: vi.fn(),
      });
    });
    const restoredShadow = document.querySelector(INTENTIONALITY_HOST_NAME)!.shadowRoot!;
    expect(restoredShadow.querySelector('[data-fl-break-pill="true"]')?.textContent).toContain('02:00');
    await act(async () => {
      ui.remove();
    });
  });

  it('updates LimitBlockedOverlay props live without remounting', async () => {
    let ui!: ReturnType<typeof mountLimitBlockedOverlay>;
    await act(async () => {
      ui = mountLimitBlockedOverlay({
        platform: 'youtube',
        hostname: 'www.youtube.com',
        usedSecondsToday: 900,
        dailyLimitMinutes: 15,
        isFrictionLocked: true,
        doc: document,
        onCloseTab: vi.fn(),
        onOpenOptions: vi.fn(),
      });
    });

    const shadow = document.querySelector(LIMIT_OVERLAY_HOST_NAME)!.shadowRoot!;
    expect(shadow.querySelector('[data-fl-friction-notice="true"]')).not.toBeNull();
    expect(shadow.querySelector('[data-fl-limit-usage="true"]')?.textContent).toContain('15m');

    await act(async () => {
      ui.update({
        platform: 'youtube',
        hostname: 'www.youtube.com',
        usedSecondsToday: 1200,
        dailyLimitMinutes: 20,
        isFrictionLocked: false,
        onCloseTab: vi.fn(),
        onOpenOptions: vi.fn(),
      });
    });

    expect(shadow.querySelector('[data-fl-friction-notice="true"]')).toBeNull();
    expect(shadow.querySelector('[data-fl-limit-usage="true"]')?.textContent).toContain('20m');

    await act(async () => {
      ui.remove();
    });
  });

  it('renders BlockedPageVisual in LimitBlockedOverlay when enabled and hides it when disabled or minimal', async () => {
    const appearance = {
      ...createDefaultBlockedPageAppearance(),
      mode: 'preset' as const,
      presetId: 'touch-grass' as const,
      showOnDailyLimit: true,
    };

    let ui!: ReturnType<typeof mountLimitBlockedOverlay>;
    await act(async () => {
      ui = mountLimitBlockedOverlay({
        platform: 'youtube',
        hostname: 'www.youtube.com',
        usedSecondsToday: 1800,
        dailyLimitMinutes: 30,
        isFrictionLocked: false,
        blockedPageAppearance: appearance,
        doc: document,
        onCloseTab: vi.fn(),
        onOpenOptions: vi.fn(),
      });
    });

    const shadow = document.querySelector(LIMIT_OVERLAY_HOST_NAME)!.shadowRoot!;
    expect(shadow.querySelector('[data-fl-blocked-visual="true"]')).not.toBeNull();
    expect(shadow.textContent).toContain('Go Touch Grass');

    // Disable showOnDailyLimit -> visual disappears
    await act(async () => {
      ui.update({
        platform: 'youtube',
        hostname: 'www.youtube.com',
        usedSecondsToday: 1800,
        dailyLimitMinutes: 30,
        isFrictionLocked: false,
        blockedPageAppearance: { ...appearance, showOnDailyLimit: false },
        onCloseTab: vi.fn(),
        onOpenOptions: vi.fn(),
      });
    });
    expect(shadow.querySelector('[data-fl-blocked-visual="true"]')).toBeNull();

    // Minimal mode ('none') -> visual stays hidden even if showOnDailyLimit is true
    await act(async () => {
      ui.update({
        platform: 'youtube',
        hostname: 'www.youtube.com',
        usedSecondsToday: 1800,
        dailyLimitMinutes: 30,
        isFrictionLocked: false,
        blockedPageAppearance: { ...appearance, mode: 'none' },
        onCloseTab: vi.fn(),
        onOpenOptions: vi.fn(),
      });
    });
    expect(shadow.querySelector('[data-fl-blocked-visual="true"]')).toBeNull();

    await act(async () => {
      ui.remove();
    });
  });

  it('mounts SiteBlockedOverlay in Shadow DOM with custom artwork, headline, message, and actions', async () => {
    const onLeaveSite = vi.fn();
    const onOpenOptions = vi.fn();

    let ui!: ReturnType<typeof mountSiteBlockedOverlay>;
    await act(async () => {
      ui = mountSiteBlockedOverlay({
        platform: 'facebook',
        hostname: 'www.facebook.com',
        appearance: {
          ...createDefaultBlockedPageAppearance(),
          mode: 'preset',
          presetId: 'dog-bonk',
          customHeadline: 'No Scrolling Today',
          customMessage: 'Finish your project milestone first.',
          showOnFullSiteBlock: true,
        },
        isFrictionLocked: true,
        doc: document,
        onLeaveSite,
        onOpenOptions,
      });
    });

    const shadow = document.querySelector(SITE_BLOCKED_OVERLAY_HOST_NAME)!.shadowRoot!;
    expect(shadow.querySelector('dialog[data-fl-site-blocked-dialog="true"]')).not.toBeNull();
    expect(shadow.querySelector('[data-fl-blocked-visual="true"]')).not.toBeNull();
    expect(shadow.textContent).toContain('No Scrolling Today');
    expect(shadow.textContent).toContain('Finish your project milestone first.');
    expect(shadow.textContent).toContain('Distraction Police');
    expect(shadow.textContent?.split('No Scrolling Today')).toHaveLength(2);
    expect(shadow.textContent?.split('Finish your project milestone first.')).toHaveLength(2);
    expect(shadow.querySelector('[data-fl-friction-notice="true"]')).not.toBeNull();

    (shadow.querySelector('[data-fl-site-blocked-leave="true"]') as HTMLButtonElement).click();
    (shadow.querySelector('[data-fl-site-blocked-options="true"]') as HTMLButtonElement).click();
    expect(onLeaveSite).toHaveBeenCalledTimes(1);
    expect(onOpenOptions).toHaveBeenCalledTimes(1);

    await act(async () => {
      ui.remove();
    });
    expect(document.querySelector(SITE_BLOCKED_OVERLAY_HOST_NAME)).toBeNull();
  });

  it('renders on-page password gate inside SiteBlockedOverlay, handles errors, and submits selected duration', async () => {
    const onUnlockSite = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, message: 'Incorrect password.' })
      .mockResolvedValueOnce({ ok: true });

    let ui!: ReturnType<typeof mountSiteBlockedOverlay>;
    await act(async () => {
      ui = mountSiteBlockedOverlay({
        platform: 'x',
        hostname: 'x.com',
        appearance: {
          ...createDefaultBlockedPageAppearance(),
          mode: 'none',
        },
        isFrictionLocked: false,
        siteAccess: {
          enabled: true,
          hasPassword: true,
          defaultUnlockMinutes: 15,
          allowedDurations: [5, 15, 30],
        },
        doc: document,
        onUnlockSite,
        onLeaveSite: vi.fn(),
        onOpenOptions: vi.fn(),
      });
    });

    const shadow = document.querySelector(SITE_BLOCKED_OVERLAY_HOST_NAME)!.shadowRoot!;
    expect(shadow.querySelector('form[data-fl-site-unlock-form="true"]')).not.toBeNull();

    // Select 30m pill and enter wrong password
    const pill30 = [...shadow.querySelectorAll('button')].find((b) =>
      b.textContent?.trim() === '30m',
    )!;
    await act(async () => {
      pill30.click();
    });

    const passInput = shadow.querySelector(
      'input[name="siteUnlockPassword"]',
    ) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(passInput, 'badpass');
      passInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      shadow
        .querySelector('form[data-fl-site-unlock-form="true"]')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onUnlockSite).toHaveBeenCalledWith('badpass', 30);
    expect(shadow.querySelector('[role="alert"]')?.textContent).toContain(
      'Incorrect password.',
    );

    // Correct password succeeds and clears input
    await act(async () => {
      setter.call(passInput, 'goodpass');
      passInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      shadow
        .querySelector('form[data-fl-site-unlock-form="true"]')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(onUnlockSite).toHaveBeenCalledWith('goodpass', 30);

    await act(async () => {
      ui.remove();
    });
  });
});
