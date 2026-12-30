// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.youtube.com/@veritasium" }
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createAnalyticsEngine } from '../../../src/background/analytics.ts';
import {
  registerBackgroundMessageRouter,
  sha256Hex,
} from '../../../src/background/router.ts';
import { createFocusScheduler } from '../../../src/background/scheduler.ts';
import { createTimeTracker } from '../../../src/background/timeTracker.ts';
import { createContentEngine } from '../../../src/engine/controller.ts';
import { broadcastToRuntime } from '../../../src/messaging/bus.ts';
import { youtubeAdapter } from '../../../src/sites/youtube.ts';
import { BUILT_IN_PROFILE_IDS } from '../../../src/storage/defaults.ts';
import { createAllOffPlatformRules } from '../../../src/storage/switchRegistry.ts';
import { createStorageStore } from '../../../src/storage/store.ts';
import type { ContextProfile, EffectiveState } from '../../../src/types/index.ts';
import { PopupApp } from '../App.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('PopupApp', () => {
  const fixedNow = new Date(2026, 11, 20, 10, 30, 0); // Sun Dec 20 2026 10:30 local
  let store: ReturnType<typeof createStorageStore>;
  let unsubRouter: (() => void) | null = null;
  let container: HTMLDivElement;
  let root: Root | null = null;
  let lastBroadcastState: EffectiveState | null = null;
  let mockTabUrl = 'https://www.youtube.com/@veritasium';
  let mockTabId = 7;

  function setupRouter(
    onBroadcast?: (state: EffectiveState) => Promise<void>,
  ) {
    const analytics = createAnalyticsEngine({ store });
    const timeTracker = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
    });
    const scheduler = createFocusScheduler({
      store,
      storageArea: fakeBrowser.storage.local,
    });
    unsubRouter = registerBackgroundMessageRouter({
      store,
      analytics,
      scheduler,
      timeTracker,
      storageArea: fakeBrowser.storage.local,
      now: () => fixedNow,
      broadcastState: async (state) => {
        lastBroadcastState = state;
        await onBroadcast?.(state);
        await broadcastToRuntime('STATE_UPDATED', { effectiveState: state });
      },
    });
  }

  async function renderPopup(
    extraProps?: { onClosePopup?: () => void },
  ): Promise<void> {
    await act(async () => {
      root = createRoot(container);
      root.render(
        <PopupApp
          storageStore={store}
          now={() => fixedNow}
          onClosePopup={extraProps?.onClosePopup}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 20));
    });
  }

  async function clickButton(el: Element): Promise<void> {
    await act(async () => {
      (el as HTMLElement).click();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 20));
    });
  }

  function findButtonByText(text: string): HTMLButtonElement {
    const buttons = [...container.querySelectorAll('button')];
    const match = buttons.find((b) => b.textContent?.includes(text));
    if (!match) {
      throw new Error(`Button containing "${text}" not found`);
    }
    return match;
  }

  beforeEach(async () => {
    fakeBrowser.reset();
    lastBroadcastState = null;
    mockTabUrl = 'https://www.youtube.com/@veritasium';
    mockTabId = 7;

    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(fixedNow);

    vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation(
      (async () => [
        { id: mockTabId, url: mockTabUrl, active: true } as Browser.tabs.Tab,
      ]) as typeof fakeBrowser.tabs.query,
    );
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockResolvedValue(undefined);
    vi.spyOn(fakeBrowser.tabs, 'create').mockImplementation(
      (async () => ({ id: 99 }) as Browser.tabs.Tab) as typeof fakeBrowser.tabs.create,
    );

    container = document.createElement('div');
    document.body.innerHTML = '';
    document.body.appendChild(container);
    document.documentElement.className = '';
    for (const attr of [...document.documentElement.attributes]) {
      document.documentElement.removeAttribute(attr.name);
    }
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    unsubRouter?.();
    unsubRouter = null;
    vi.restoreAllMocks();
  });

  it('renders YouTube toggles, switches User/Creator modes and custom profiles, and applies quick presets', async () => {
    const customProfile: ContextProfile = {
      id: 'deep-study',
      name: 'Deep Study',
      baseMode: 'USER',
      isBuiltIn: false,
      visualModifiers: {
        stopAutoplay: true,
        blurThumbnails: true,
        grayscaleMode: false,
      },
      defaultRedirects: { youtube: '/feed/subscriptions' },
      rules: createAllOffPlatformRules(),
      createdAt: fixedNow.toISOString(),
      updatedAt: fixedNow.toISOString(),
    };
    await store.upsertProfile(customProfile);
    setupRouter();
    await renderPopup();

    expect(container.textContent).toContain('FocusLayer');
    expect(container.textContent).toContain('youtube.com');
    expect(container.textContent).toContain('Hide Shorts');
    expect(container.textContent).toContain('Hide Mixes');
    expect(container.textContent).toContain('Hide Like Counts');

    // Switch to Creator Mode
    await clickButton(findButtonByText('Creator Mode'));
    expect((await store.getSettings()).activeMode).toBe('CREATOR');
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.CREATOR_MODE,
    );

    // Switch to Custom Profile via dropdown
    const select = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        'value',
      )?.set;
      setter?.call(select, 'deep-study');
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect((await store.getSettings()).activeProfileId).toBe('deep-study');

    // Quick preset pills: "Just the video" and "No numbers"
    await clickButton(findButtonByText('Just the video'));
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO,
    );

    await clickButton(findButtonByText('No numbers'));
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.NO_NUMBERS,
    );
  });

  it('gates Master Pause behind interactive Friction Lock modal and auto-retries on unlock', async () => {
    const pinHash = await sha256Hex('9999');
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash,
        cooldownSeconds: 60,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    setupRouter();
    await renderPopup();

    const masterSwitch = container.querySelector(
      'button[aria-label="Master FocusLayer protection"]',
    ) as HTMLButtonElement;
    expect(masterSwitch.getAttribute('aria-checked')).toBe('true');

    // First attempt opens interactive FrictionUnlockModal inside Popup
    await clickButton(masterSwitch);
    expect((await store.getSettings()).isPaused).toBe(false);
    expect(container.querySelector('dialog[open]')).not.toBeNull();
    expect(container.textContent).toContain('Friction Lock Active');

    // Cancelling closes modal and shows alert banner with Unlock button
    await clickButton(findButtonByText('Cancel'));
    expect(container.querySelector('dialog[open]')).toBeNull();
    expect((await store.getSettings()).isPaused).toBe(false);
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Unlock Friction Lock');

    // Attempt again -> wrong PIN shows error -> correct PIN unlocks AND auto-pauses
    await clickButton(masterSwitch);
    const pinInput = container.querySelector('input[name="pin"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(pinInput, '0000');
      pinInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await clickButton(findButtonByText('Unlock'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Incorrect PIN',
    );
    expect((await store.getSettings()).isPaused).toBe(false);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(pinInput, '9999');
      pinInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await clickButton(findButtonByText('Unlock'));
    expect((await store.getSettings()).isPaused).toBe(true);
    expect(container.querySelector('dialog[open]')).toBeNull();
  });

  it('shows all 7 Facebook toggles on facebook.com and quick-switcher on unsupported tabs', async () => {
    mockTabUrl = 'https://www.facebook.com/';
    setupRouter();
    await renderPopup();

    expect(container.textContent).toContain('facebook.com');
    for (const label of [
      'Hide Reels',
      'Hide Stories',
      'Hide Videos / Watch',
      'Hide Sponsored & Ads',
      'Hide News Feed',
      'Hide Marketplace',
      'Hide Gaming',
    ]) {
      expect(container.textContent).toContain(label);
    }

    // Re-render on unsupported site
    await act(async () => {
      root?.unmount();
    });
    mockTabUrl = 'https://example.com/article';
    await renderPopup();

    expect(container.textContent).toContain('Unsupported tab');
    const switchGroup = container.querySelector(
      '[aria-label="Quick switch platform"]',
    );
    expect(switchGroup?.querySelectorAll('button')).toHaveLength(7);

    // Switch to Instagram via quick switcher
    await clickButton(
      [...switchGroup!.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('IG'),
      )!,
    );
    expect(container.textContent).toContain('Hide Explore');

    // Zap Element is enabled on any http(s) website (including example.com)
    expect(findButtonByText('Zap Element').disabled).toBe(false);

    // Zap Element is disabled on browser-internal pages (chrome://extensions/)
    await act(async () => {
      root?.unmount();
    });
    mockTabUrl = 'chrome://extensions/';
    await renderPopup();
    expect(findButtonByText('Zap Element').disabled).toBe(true);
  });

  it('launches Element Zapper and toggles channel Whitelist live', async () => {
    const onClosePopup = vi.fn();
    const sendTabSpy = vi
      .spyOn(fakeBrowser.tabs, 'sendMessage')
      .mockResolvedValue(undefined);
    vi.spyOn(fakeBrowser.tabs, 'get').mockImplementation(
      (async () => ({
        id: mockTabId,
        url: mockTabUrl,
      }) as Browser.tabs.Tab) as typeof fakeBrowser.tabs.get,
    );

    setupRouter();
    await renderPopup({ onClosePopup });

    // Whitelist @veritasium
    const wlBtn = findButtonByText('Whitelist @veritasium');
    await clickButton(wlBtn);
    expect(await store.getWhitelist()).toHaveLength(1);
    expect(container.textContent).toContain('Whitelisted');

    // Toggle off whitelist
    await clickButton(findButtonByText('Whitelisted'));
    expect(await store.getWhitelist()).toHaveLength(0);

    // Zap Element sends START_ZAPPER_MODE and closes popup
    await clickButton(findButtonByText('Zap Element'));
    expect(sendTabSpy).toHaveBeenCalledWith(
      mockTabId,
      expect.objectContaining({
        kind: 'FL_EVENT',
        type: 'TOGGLE_ZAPPER_OVERLAY',
        payload: { active: true },
      }),
    );
    expect(onClosePopup).toHaveBeenCalledTimes(1);
  });

  it('shows active guardrails, weekly footer metrics, and opens deep-linked Options tabs', async () => {
    await store.upsertSchedule({
      id: 'sched-1',
      name: 'Morning Focus',
      profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
      daysOfWeek: [0, 1, 2, 3, 4],
      startTime: '09:00',
      endTime: '12:00',
      enabled: true,
    });
    await store.updateSiteLimit('youtube', 30, true, fixedNow);
    await store.incrementSiteUsage('youtube', 840, fixedNow); // 14m / 30m
    await store.recordAnalyticsBatch(
      [
        { platform: 'youtube', contentType: 'shorts', count: 12 }, // 540s
        { platform: 'youtube', contentType: 'ads', count: 6 }, // 60s
      ],
      fixedNow,
    );
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: null,
        cooldownSeconds: 60,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    setupRouter();
    await renderPopup();

    expect(container.textContent).toContain('Morning Focus until 12:00');
    expect(container.textContent).toContain('14m / 30m today');
    expect(container.textContent).toContain('60s Cool-down active');
    expect(container.textContent).toContain(
      'This week: 18 hidden · ~10 min reclaimed',
    );

    const progress = container.querySelector('[role="progressbar"]');
    expect(progress?.getAttribute('aria-valuenow')).toBe('14');
    expect(progress?.getAttribute('aria-valuemax')).toBe('30');

    const tabsCreateSpy = vi.spyOn(fakeBrowser.tabs, 'create');
    const base = fakeBrowser.runtime.getURL('/options.html');

    await clickButton(
      container.querySelector('button[aria-label="Manage Focus Schedule"]')!,
    );
    expect(tabsCreateSpy).toHaveBeenLastCalledWith({ url: `${base}#schedules` });

    await clickButton(
      container.querySelector('button[aria-label="Manage Daily Site Limits"]')!,
    );
    expect(tabsCreateSpy).toHaveBeenLastCalledWith({ url: `${base}#limits` });

    await clickButton(
      container.querySelector('button[aria-label="Manage Friction Lock"]')!,
    );
    expect(tabsCreateSpy).toHaveBeenLastCalledWith({ url: `${base}#friction` });

    await clickButton(findButtonByText('This week: 18 hidden'));
    expect(tabsCreateSpy).toHaveBeenLastCalledWith({ url: `${base}#reports` });
  });

  it('live-updates an active content engine immediately when toggling Hide Shorts and Master Pause', async () => {
    const engine = createContentEngine({
      adapter: youtubeAdapter,
      doc: document,
      win: window,
      storageStore: store,
    });
    setupRouter(async (state) => {
      engine.applyState(state);
    });

    await engine.start();
    await renderPopup();

    expect(
      document.documentElement.hasAttribute('data-fl-youtube-hide-shorts-home'),
    ).toBe(false);

    // Toggle Hide Shorts ON in Popup -> active tab HTML attribute flips immediately
    const shortsLabel = [...container.querySelectorAll('span')].find(
      (s) => s.textContent === 'Hide Shorts',
    )!;
    const shortsSwitch = container.querySelector(
      `button[aria-labelledby="${shortsLabel.id}"]`,
    )!;
    await clickButton(shortsSwitch);

    expect(lastBroadcastState?.rules.youtube['hide_shorts_home']).toBe(true);
    expect(
      document.documentElement.hasAttribute('data-fl-youtube-hide-shorts-home'),
    ).toBe(true);

    // Toggle Master Pause ON -> HTML attribute clears immediately with zero reload
    const masterSwitch = container.querySelector(
      'button[aria-label="Master FocusLayer protection"]',
    )!;
    await clickButton(masterSwitch);

    expect(lastBroadcastState?.isPaused).toBe(true);
    expect(
      document.documentElement.hasAttribute('data-fl-youtube-hide-shorts-home'),
    ).toBe(false);

    // Resume Master Protection -> Hide Shorts re-applies immediately
    await clickButton(masterSwitch);
    expect(lastBroadcastState?.isPaused).toBe(false);
    expect(
      document.documentElement.hasAttribute('data-fl-youtube-hide-shorts-home'),
    ).toBe(true);

    engine.destroy();
  });

  it('does not loop tabs.query when mounted without an explicit now prop', async () => {
    setupRouter();
    const querySpy = vi.spyOn(fakeBrowser.tabs, 'query');

    await act(async () => {
      root = createRoot(container);
      root.render(<PopupApp storageStore={store} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    expect(querySpy).toHaveBeenCalledTimes(1);
  });

  it('matches canonical whitelist aliases (typescript <-> r/typescript) without creating duplicates', async () => {
    await store.saveWhitelist([
      {
        id: 'wl-reddit-ts',
        platform: 'reddit',
        identifier: 'typescript',
        label: 'typescript',
        exemptRules: ['*'],
        createdAt: fixedNow.toISOString(),
      },
    ]);
    mockTabUrl = 'https://www.reddit.com/r/typescript/';
    setupRouter();
    await renderPopup();

    const wlBtn = findButtonByText('Whitelisted');
    await clickButton(wlBtn);
    expect(await store.getWhitelist()).toHaveLength(0);
  });

  it('shows partial N/M · Custom badge on multi-rule quick toggles and reflects active sub-rules', async () => {
    await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    // Disable 2 of 6 YouTube Shorts rules (home + sidebar), leaving 4/6 active
    await store.updateRule(
      BUILT_IN_PROFILE_IDS.USER_MODE,
      'youtube',
      'hide_shorts_home',
      false,
    );
    await store.updateRule(
      BUILT_IN_PROFILE_IDS.USER_MODE,
      'youtube',
      'hide_shorts_sidebar',
      false,
    );

    mockTabUrl = 'https://www.youtube.com/';
    setupRouter();
    await renderPopup();

    const customBadge = findButtonByText('4/6 · Custom');
    expect(customBadge).toBeDefined();

    // Hide Shorts switch reflects partial-active (ON) rather than falsely OFF
    const shortsLabel = [...container.querySelectorAll('span')].find(
      (s) => s.textContent === 'Hide Shorts',
    )!;
    const shortsSwitch = container.querySelector(
      `button[aria-labelledby="${shortsLabel.id}"]`,
    ) as HTMLButtonElement;
    expect(shortsSwitch.getAttribute('aria-checked')).toBe('true');

    // Clicking the Custom badge opens Options #controls
    const tabsCreateSpy = vi.spyOn(fakeBrowser.tabs, 'create');
    await clickButton(customBadge);
    expect(tabsCreateSpy).toHaveBeenCalledWith({
      url: `${fakeBrowser.runtime.getURL('/options.html')}#controls`,
    });
  });

  it('quick-blocks and unblocks an arbitrary website from the Popup with status pill', async () => {
    mockTabUrl = 'https://www.espn.com/nba';
    setupRouter();
    await renderPopup();

    expect(container.textContent).toContain('espn.com');
    const blockBtn = findButtonByText('Block Site');
    await clickButton(blockBtn);

    const savedAfterBlock = await store.getBlocklist();
    expect(savedAfterBlock).toHaveLength(1);
    expect(savedAfterBlock[0]?.domain).toBe('espn.com');
    expect(container.textContent).toContain('Blocked');

    const unblockBtn = findButtonByText('Unblock');
    await clickButton(unblockBtn);
    expect(await store.getBlocklist()).toHaveLength(0);
    expect(container.textContent).toContain('Block Site');
  });

  it('unblocks parent domain rule from a subdomain tab and removes exception from an exempted tab', async () => {
    await store.saveBlocklist([
      {
        id: 'b-parent',
        domain: 'espn.com',
        matchSubdomains: true,
        redirectUrl: null,
        enabled: true,
        createdAt: fixedNow.toISOString(),
      },
    ]);
    await store.saveDomainExceptions([
      {
        id: 'e-docs',
        domain: 'docs.espn.com',
        matchSubdomains: false,
        enabled: true,
        createdAt: fixedNow.toISOString(),
      },
    ]);

    // Subdomain tab matched by parent espn.com rule -> Unblock removes parent rule
    mockTabUrl = 'https://nba.espn.com/scores';
    setupRouter();
    await renderPopup();
    expect(container.textContent).toContain('Blocked');
    await clickButton(findButtonByText('Unblock'));
    expect(await store.getBlocklist()).toHaveLength(0);

    // Exempted tab -> Remove Exception button removes docs.espn.com exception
    await act(async () => {
      root?.unmount();
      root = null;
    });
    mockTabUrl = 'https://docs.espn.com/';
    await renderPopup();
    expect(container.textContent).toContain('Exempt');
    await clickButton(findButtonByText('Remove Exception'));
    expect(await store.getDomainExceptions()).toHaveLength(0);
    expect(container.textContent).toContain('Block Site');
  });

  it('starts, pauses, resumes, and resets a Pomodoro focus session from the Popup', async () => {
    setupRouter();
    await renderPopup();

    const pomoCard = container.querySelector('[data-fl-popup-pomodoro="true"]');
    expect(pomoCard?.textContent).toContain('25m / 5m');

    await clickButton(findButtonByText('Start Focus'));
    expect(pomoCard?.textContent).toContain('Focus');
    expect(pomoCard?.textContent).toContain('25:00');

    await clickButton(
      container.querySelector('button[aria-label="Pause Pomodoro"]')!,
    );
    expect(
      container.querySelector('button[aria-label="Resume Pomodoro"]'),
    ).not.toBeNull();

    await clickButton(
      container.querySelector('button[aria-label="Reset Pomodoro"]')!,
    );
    expect(pomoCard?.textContent).toContain('Start Focus');
  });
});
