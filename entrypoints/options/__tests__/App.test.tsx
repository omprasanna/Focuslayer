// @vitest-environment happy-dom
// @vitest-environment-options { "url": "chrome-extension://focuslayer/options.html" }
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createAnalyticsEngine } from '../../../src/background/analytics.ts';
import { registerBackgroundMessageRouter } from '../../../src/background/router.ts';
import { createFocusScheduler } from '../../../src/background/scheduler.ts';
import { createTimeTracker } from '../../../src/background/timeTracker.ts';
import { broadcastToRuntime } from '../../../src/messaging/bus.ts';
import { BUILT_IN_PROFILE_IDS } from '../../../src/storage/defaults.ts';
import { createStorageStore } from '../../../src/storage/store.ts';
import { sha256Hex } from '../../../src/utils/crypto.ts';
import { OptionsApp } from '../App.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('OptionsApp', () => {
  let fixedNow = new Date(2026, 11, 20, 10, 30, 0);
  let store: ReturnType<typeof createStorageStore>;
  let unsubRouter: (() => void) | null = null;
  let container: HTMLDivElement;
  let root: Root | null = null;

  function setupRouter() {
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
        await broadcastToRuntime('STATE_UPDATED', { effectiveState: state });
      },
    });
  }

  async function renderOptions(hash = '#controls'): Promise<void> {
    window.location.hash = hash;
    await act(async () => {
      root = createRoot(container);
      root.render(<OptionsApp storageStore={store} now={() => fixedNow} />);
    });
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 30));
    });
  }

  async function clickEl(el: Element): Promise<void> {
    await act(async () => {
      (el as HTMLElement).click();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 25));
    });
  }

  async function setInputValue(
    input: HTMLInputElement | HTMLSelectElement,
    value: string,
  ): Promise<void> {
    await act(async () => {
      if (input instanceof HTMLSelectElement) {
        input.value = value;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set;
        setter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 30));
    });
  }

  async function flush(ms = 25): Promise<void> {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  }

  function findButton(text: string): HTMLButtonElement {
    const match = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(text),
    );
    if (!match) throw new Error(`Button containing "${text}" not found`);
    return match;
  }

  beforeEach(async () => {
    fakeBrowser.reset();
    fixedNow = new Date(2026, 11, 20, 10, 30, 0);
    window.location.hash = '#controls';
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(fixedNow);
    setupRouter();

    container = document.createElement('div');
    document.body.innerHTML = '';
    document.body.appendChild(container);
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

  it('renders all 7 sidebar tabs and routes hash aliases to live Step 10 tabs', async () => {
    await renderOptions('#limits');

    for (const label of [
      'Controls (100+)',
      'Profiles & Presets',
      'Keywords, Whitelist & Zapper',
      'Schedules & Limits',
      'Friction Locks',
      '12-Week Reports',
      'Backup & Settings',
    ]) {
      expect(container.querySelector('nav')?.textContent).toContain(label);
    }
    expect(container.querySelector('h1')?.textContent).toContain('Schedules & Limits');
    expect(container.textContent).not.toContain('Coming in Step 10');

    await clickEl(findButton('Friction Locks'));
    expect(container.querySelector('h1')?.textContent).toContain('Friction Locks');

    await clickEl(findButton('12-Week Reports'));
    expect(container.querySelector('h1')?.textContent).toContain('12-Week Reports');
  });

  it('searches across 100+ switches, toggles rules/modifiers/redirects, and resets a platform to OFF', async () => {
    await renderOptions('#controls');

    // Live search finds X's Hide Grok switch
    const searchInput = container.querySelector(
      'input[aria-label="Search switches"]',
    ) as HTMLInputElement;
    await setInputValue(searchInput, 'Grok');
    expect(container.textContent).toContain('Hide Grok');
    expect(container.textContent).not.toContain('Hide Shorts on Home');

    const grokLabel = [...container.querySelectorAll('span')].find(
      (s) => s.textContent === 'Hide Grok',
    )!;
    await clickEl(container.querySelector(`button[aria-labelledby="${grokLabel.id}"]`)!);
    expect(
      (await store.getProfile(BUILT_IN_PROFILE_IDS.DEFAULT))?.rules.x['hide_grok'],
    ).toBe(true);

    // Search finds global Grayscale mode
    await setInputValue(searchInput, 'grayscale');
    expect(container.textContent).toContain('Grayscale mode');
    const grayLabel = [...container.querySelectorAll('span')].find(
      (s) => s.textContent === 'Grayscale mode',
    )!;
    await clickEl(container.querySelector(`button[aria-labelledby="${grayLabel.id}"]`)!);
    expect(
      (await store.getProfile(BUILT_IN_PROFILE_IDS.DEFAULT))?.visualModifiers
        .grayscaleMode,
    ).toBe(true);

    // Clear search, select X platform filter, update default landing feed, then reset X to OFF
    await setInputValue(searchInput, '');
    await clickEl(findButton('X (Twitter)'));
    const redirectSelect = container.querySelector(
      '#fl-single-redirect-x',
    ) as HTMLSelectElement;
    await setInputValue(redirectSelect, '/home');
    expect(
      (await store.getProfile(BUILT_IN_PROFILE_IDS.DEFAULT))?.defaultRedirects.x,
    ).toBe('/home');

    await clickEl(findButton('Reset platform to OFF'));
    expect(
      (await store.getProfile(BUILT_IN_PROFILE_IDS.DEFAULT))?.rules.x['hide_grok'],
    ).toBe(false);
  });

  it('creates, clones, renames, customizes, and deletes custom Context Profiles', async () => {
    await renderOptions('#profiles');

    // Create custom profile
    await clickEl(findButton('New Profile'));
    const nameInput = container.querySelector(
      '#fl-new-profile-name',
    ) as HTMLInputElement;
    await setInputValue(nameInput, 'Deep Study');
    await clickEl(findButton('Create Profile'));

    let profiles = await store.getProfiles();
    const deepStudy = Object.values(profiles).find(
      (p) => p.name === 'Deep Study',
    );
    expect(deepStudy).toBeDefined();

    // Clone custom profile
    await clickEl(
      container.querySelector('button[aria-label="Clone Deep Study"]')!,
    );
    profiles = await store.getProfiles();
    expect(
      Object.values(profiles).some((p) => p.name === 'Deep Study (Copy)'),
    ).toBe(true);

    // Rename Deep Study
    await clickEl(
      container.querySelector('button[aria-label="Rename Deep Study"]')!,
    );
    const renameInput = container.querySelector(
      'input[aria-label="Rename Deep Study"]',
    ) as HTMLInputElement;
    await setInputValue(renameInput, 'Morning Focus');
    await clickEl(container.querySelector('button[aria-label="Save name"]')!);

    profiles = await store.getProfiles();
    expect(
      Object.values(profiles).some((p) => p.name === 'Morning Focus'),
    ).toBe(true);

    // Delete Morning Focus (inline confirmation)
    await clickEl(
      container.querySelector('button[aria-label="Delete Morning Focus"]')!,
    );
    await clickEl(findButton('Confirm Delete'));

    profiles = await store.getProfiles();
    expect(
      Object.values(profiles).some((p) => p.name === 'Morning Focus'),
    ).toBe(false);

    // Edit rules on "No numbers" preset jumps to Controls tab with preset selected
    await clickEl(findButton('Edit rules'));
    expect(container.querySelector('h1')?.textContent).toContain('Granular Controls');
  });

  it('manages keywords, whitelist exemptions, and tests/deletes zapped selectors', async () => {
    await store.addZappedElement({
      platform: 'youtube',
      hostname: 'www.youtube.com',
      cssSelector: '#promo-banner',
      label: 'Promo banner',
    });

    vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation(
      (async () => [
        { id: 11, url: 'https://www.youtube.com/' } as Browser.tabs.Tab,
      ]) as typeof fakeBrowser.tabs.query,
    );
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation(
      (async () => ({
        valid: true,
        matchedCount: 2,
      })) as typeof fakeBrowser.tabs.sendMessage,
    );

    await renderOptions('#keywords');

    // Invalid regex rejected inline
    const kwInput = container.querySelector(
      'input[aria-label="Keyword or regex pattern"]',
    ) as HTMLInputElement;
    await clickEl(findButton('Regex'));
    await setInputValue(kwInput, '[unclosed(');
    await clickEl(findButton('Add Rule'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Invalid regex',
    );
    expect(await store.getKeywords()).toHaveLength(0);

    // Valid keyword added and deleted
    await clickEl(findButton('Regex'));
    await setInputValue(kwInput, 'spoiler alert');
    await clickEl(findButton('Add Rule'));
    expect(await store.getKeywords()).toHaveLength(1);

    await clickEl(
      container.querySelector(
        'button[aria-label="Delete keyword rule spoiler alert"]',
      )!,
    );
    expect(await store.getKeywords()).toHaveLength(0);

    // Whitelist add, toggle exemption, and remove
    const wlInput = container.querySelector(
      'input[aria-label="Whitelist identifier"]',
    ) as HTMLInputElement;
    await setInputValue(wlInput, '@3blue1brown');
    await clickEl(findButton('Add to Whitelist'));
    expect(await store.getWhitelist()).toHaveLength(1);

    const metricsCheckbox = container.querySelector(
      'input[aria-label="@3blue1brown Show Metrics"]',
    ) as HTMLInputElement;
    await clickEl(metricsCheckbox);
    expect((await store.getWhitelist())[0]?.exemptRules).toContain(
      'hide_like_counts',
    );

    await clickEl(
      container.querySelector(
        'button[aria-label="Remove @3blue1brown from whitelist"]',
      )!,
    );
    expect(await store.getWhitelist()).toHaveLength(0);

    // Zapped selector Test / Highlight and Delete
    expect(container.textContent).toContain('www.youtube.com');
    expect(container.textContent).toContain('#promo-banner');
    await clickEl(findButton('Test / Highlight'));
    expect(container.textContent).toContain('Highlighted 2 matches');

    await clickEl(
      container.querySelector(
        'button[aria-label="Delete zapped selector Promo banner"]',
      )!,
    );
    expect(await store.getZappedElements()).toHaveLength(0);
  });

  it('configures Intentionality Prompt, exports JSON, validates/previews/applies Import JSON, and resets all settings', async () => {
    await renderOptions('#settings');

    // Toggle Intentionality Prompt ON
    await clickEl(
      container.querySelector('button[aria-label="Enable Intentionality Prompt"]')!,
    );
    expect((await store.getSettings()).intentionality.enabled).toBe(true);

    // Toggle YouTube off from enabled sites
    await clickEl(findButton('YouTube'));
    expect((await store.getSettings()).intentionality.platforms).not.toContain(
      'youtube',
    );

    // Export JSON creates a valid FocusLayerExportV1 backup
    const createUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock-url');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await clickEl(findButton('Export JSON'));
    expect(createUrlSpy).toHaveBeenCalledTimes(1);

    // Import malformed JSON shows Zod validation errors without mutating storage
    const fileInput = container.querySelector(
      'input[aria-label="Import JSON backup file"]',
    ) as HTMLInputElement;
    const badFile = new File(
      [JSON.stringify({ app: 'WrongApp', schemaVersion: 99 })],
      'bad.json',
      { type: 'application/json' },
    );
    await act(async () => {
      Object.defineProperty(fileInput, 'files', {
        value: [badFile],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Import validation failed',
    );

    // Import valid JSON previews then applies cleanly
    const validExport = await store.exportConfig({ now: fixedNow });
    validExport.data.settings.intentionality.enabled = false;
    const goodFile = new File([JSON.stringify(validExport)], 'good.json', {
      type: 'application/json',
    });
    await act(async () => {
      Object.defineProperty(fileInput, 'files', {
        value: [goodFile],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(container.querySelector('[data-fl-import-preview="true"]')).not.toBeNull();
    await clickEl(findButton('Apply Import'));
    expect((await store.getSettings()).intentionality.enabled).toBe(false);

    // Reset All Settings confirmation dialog resets custom keyword back to empty
    await store.saveKeywords([
      {
        id: 'kw-temp',
        pattern: 'temp',
        isRegex: false,
        platforms: ['ALL'],
        enabled: true,
        createdAt: fixedNow.toISOString(),
      },
    ]);
    await clickEl(findButton('Reset All Settings'));
    await clickEl(findButton('Confirm Reset'));
    expect(await store.getKeywords()).toHaveLength(0);
  });

  it('does not loop getSettings when mounted without an explicit now prop', async () => {
    const getSettingsSpy = vi.spyOn(store, 'getSettings');

    await act(async () => {
      root = createRoot(container);
      root.render(<OptionsApp storageStore={store} />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    expect(getSettingsSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks duplicate canonical whitelist entries and shows Collapse all immediately on single-platform Controls view', async () => {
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

    await renderOptions('#controls');
    await clickEl(findButton('YouTube'));
    // Categories default to open on single-platform view, so button must read "Collapse all"
    expect(findButton('Collapse all')).toBeDefined();
    await clickEl(findButton('Collapse all'));
    expect(findButton('Expand all')).toBeDefined();

    // Navigate to Whitelist section and attempt adding duplicate r/typescript
    await clickEl(findButton('Keywords, Whitelist & Zapper'));
    const wlPlatformSelect = container.querySelector(
      'select[aria-label="Whitelist platform"]',
    ) as HTMLSelectElement;
    const wlInput = container.querySelector(
      'input[aria-label="Whitelist identifier"]',
    ) as HTMLInputElement;
    await setInputValue(wlPlatformSelect, 'reddit');
    await setInputValue(wlInput, 'r/typescript');
    await clickEl(findButton('Add to Whitelist'));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'already whitelisted',
    );
    expect(await store.getWhitelist()).toHaveLength(1);
  });

  it('creates schedules, rejects overlaps, updates daily limits, and enforces presets', async () => {
    await renderOptions('#schedules');

    // Create a schedule block
    await clickEl(findButton('New Schedule'));
    const nameInput = container.querySelector(
      'input[name="scheduleName"]',
    ) as HTMLInputElement;
    const startInput = container.querySelector(
      'input[name="startTime"]',
    ) as HTMLInputElement;
    const endInput = container.querySelector(
      'input[name="endTime"]',
    ) as HTMLInputElement;
    await setInputValue(nameInput, 'Work Deep Focus');
    await setInputValue(startInput, '09:00');
    await setInputValue(endInput, '12:00');
    await clickEl(findButton('Save Schedule'));

    expect(await store.getSchedules()).toHaveLength(1);
    expect(container.textContent).toContain('Work Deep Focus');

    // Attempt creating an overlapping block
    await clickEl(findButton('New Schedule'));
    await setInputValue(
      container.querySelector('input[name="scheduleName"]') as HTMLInputElement,
      'Conflict Block',
    );
    await setInputValue(
      container.querySelector('input[name="startTime"]') as HTMLInputElement,
      '11:00',
    );
    await setInputValue(
      container.querySelector('input[name="endTime"]') as HTMLInputElement,
      '14:00',
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'overlaps with "Work Deep Focus"',
    );
    await clickEl(findButton('Save Schedule'));
    expect(await store.getSchedules()).toHaveLength(1);
    await clickEl(findButton('Cancel'));

    // Update YouTube daily limit via 30m preset and enable toggle
    await clickEl(
      container.querySelector(
        'button[aria-label="Enable daily limit for YouTube"]',
      )!,
    );
    await clickEl(
      container.querySelector(
        'button[aria-label="Set YouTube limit to 30 minutes"]',
      )!,
    );
    let limits = await store.getLimits(fixedNow);
    expect(limits.youtube.enabled).toBe(true);
    expect(limits.youtube.dailyLimitMinutes).toBe(30);

    // Custom minute input (45m)
    const customInput = container.querySelector(
      'input#fl-limit-custom-youtube',
    ) as HTMLInputElement;
    await setInputValue(customInput, '45');
    await clickEl(
      container.querySelector(
        'button[aria-label="Apply custom limit for YouTube"]',
      )!,
    );
    limits = await store.getLimits(fixedNow);
    expect(limits.youtube.dailyLimitMinutes).toBe(45);
  });

  it('sets SHA-256 PIN, gates rule loosening with Unlock Modal auto-retry, and toggles lock layers', async () => {
    await store.updateRule(
      BUILT_IN_PROFILE_IDS.DEFAULT,
      'youtube',
      'hide_shorts_home',
      true,
    );
    await renderOptions('#friction');

    // Set PIN "4321" (must store SHA-256 hex, never plaintext)
    await setInputValue(
      container.querySelector('input[name="newPin"]') as HTMLInputElement,
      '4321',
    );
    await setInputValue(
      container.querySelector('input[name="confirmPin"]') as HTMLInputElement,
      '4321',
    );
    await clickEl(findButton('Set PIN'));

    const settingsAfterPin = await store.getSettings();
    expect(settingsAfterPin.frictionLock.pinHash).toMatch(/^[a-f0-9]{64}$/);
    expect(settingsAfterPin.frictionLock.pinHash).not.toBe('4321');

    // Tightening lock layers (cool-down + phrase) while locked stays friction-free
    await clickEl(
      container.querySelector(
        'button[aria-label="Enable 60-Second Cool-Down"]',
      )!,
    );
    await clickEl(
      container.querySelector(
        'button[aria-label="Enable 40-Character Friction-Phrase Unlock"]',
      )!,
    );
    const tightened = await store.getSettings();
    expect(tightened.frictionLock.cooldownSeconds).toBe(60);
    expect(tightened.frictionLock.phraseLockEnabled).toBe(true);

    // Go to Controls and try disabling Hide Shorts on Home -> Unlock Modal opens
    await clickEl(findButton('Controls (100+)'));
    const searchInput = container.querySelector(
      'input[aria-label="Search switches"]',
    ) as HTMLInputElement;
    await setInputValue(searchInput, 'Hide Shorts on Home');
    const shortsLabel = [...container.querySelectorAll('span')].find(
      (s) => s.textContent === 'Hide Shorts on Home',
    )!;
    await clickEl(
      container.querySelector(`button[aria-labelledby="${shortsLabel.id}"]`)!,
    );

    expect(container.querySelector('dialog[open]')).not.toBeNull();
    await setInputValue(
      container.querySelector('input[name="pin"]') as HTMLInputElement,
      '4321',
    );
    await clickEl(findButton('Unlock'));

    // Rule auto-retries and turns OFF after unlock
    expect(
      (await store.getProfile(BUILT_IN_PROFILE_IDS.DEFAULT))?.rules.youtube[
        'hide_shorts_home'
      ],
    ).toBe(false);
    expect(container.querySelector('dialog[open]')).toBeNull();
  });

  it('renders 12-Week Reports KPIs, SVG chart, filters, daily log, and Clear History dialog', async () => {
    await store.recordAnalyticsBatch(
      [
        { platform: 'youtube', contentType: 'shorts', count: 8 },
        { platform: 'instagram', contentType: 'reels', count: 4 },
        { platform: 'youtube', contentType: 'redirect', count: 2, isRedirect: true },
      ],
      fixedNow,
    );

    await renderOptions('#reports');
    expect(
      container.querySelector('[data-fl-kpi="this-week"]')?.textContent,
    ).toContain('12');
    expect(
      container.querySelector('[data-fl-kpi="redirects"]')?.textContent,
    ).toContain('2');
    expect(
      container.querySelector('svg[aria-label="12-Week Distractions Hidden Chart"]'),
    ).not.toBeNull();
    expect(container.querySelector('table')?.textContent).toContain('2026-12-20');

    // Filter by Instagram
    const siteSelect = container.querySelector(
      'select[aria-label="Filter by site"]',
    ) as HTMLSelectElement;
    await setInputValue(siteSelect, 'instagram');
    expect(
      container.querySelector('[data-fl-kpi="total-12w"]')?.textContent,
    ).toContain('4');

    // Clear History confirmation dialog
    await clickEl(findButton('Clear History'));
    await clickEl(findButton('Confirm Clear'));
    expect(Object.keys(await store.getAnalytics())).toHaveLength(0);
    expect(
      container.querySelector('[data-fl-kpi="total-12w"]')?.textContent,
    ).toContain('0');
  });

  it('does not re-save forgotten PIN after Forgot-PIN recovery retry and reverts UI on unlock expiry', async () => {
    const pinHash = await sha256Hex('4321');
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

    await renderOptions('#friction');

    // Toggle 60-Second Cool-Down OFF while locked -> opens unlock modal
    await clickEl(
      container.querySelector(
        'button[aria-label="Enable 60-Second Cool-Down"]',
      )!,
    );
    expect(container.querySelector('dialog[open]')).not.toBeNull();

    // Complete Forgot-PIN 60s recovery inside the modal -> retry must disable cooldown WITHOUT re-saving old pinHash
    const dialog = container.querySelector('dialog[open]')!;
    const forgotBtn = [...dialog.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Forgot PIN?'),
    )!;
    await clickEl(forgotBtn);
    fixedNow = new Date(fixedNow.getTime() + 60_000);
    await flush(320);
    const resetPinBtn = [...dialog.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Reset PIN & Unlock'),
    )!;
    await clickEl(resetPinBtn);
    await flush(40);

    const afterRecovery = await store.getSettings();
    expect(afterRecovery.frictionLock.pinHash).toBeNull();
    expect(afterRecovery.frictionLock.cooldownSeconds).toBe(0);

    // Re-arm phrase lock + temporary unlock window, then let the 10-minute window expire
    const unlockAt = fixedNow.getTime() + 1000;
    await store.saveSettings({
      ...(await store.getSettings()),
      frictionLock: {
        pinHash: null,
        cooldownSeconds: 0,
        phraseLockEnabled: true,
        unlockedUntil: unlockAt,
      },
    });
    await flush(40);
    expect(container.textContent).toContain('Temporarily Unlocked');

    // Advance past unlockedUntil and let the 1s interval tick
    fixedNow = new Date(unlockAt + 500);
    await flush(1150);
    expect(container.textContent).toContain('1 Lock Armed');
    expect(
      [...container.querySelectorAll('button')].some((b) =>
        b.textContent?.includes('Open Unlock Gate'),
      ),
    ).toBe(true);
  });

  it('reverts custom limit input on rejected preset and hides zero-redirect ghost bars in Reports', async () => {
    const pinHash = await sha256Hex('2468');
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    await store.updateSiteLimit('youtube', 30, true, fixedNow);
    await store.recordAnalyticsBatch(
      [
        { platform: 'youtube', contentType: 'shorts', count: 5 },
        { platform: 'youtube', contentType: 'redirect', count: 2, isRedirect: true },
      ],
      fixedNow,
    );

    await renderOptions('#schedules');

    const customInput = container.querySelector(
      'input#fl-limit-custom-youtube',
    ) as HTMLInputElement;
    expect(customInput.value).toBe('30');

    // Clicking loosening preset 60m opens Friction Lock modal; Cancel must NOT mutate custom input
    await clickEl(
      container.querySelector(
        'button[aria-label="Set YouTube limit to 60 minutes"]',
      )!,
    );
    expect(container.querySelector('dialog[open]')).not.toBeNull();
    await clickEl(findButton('Cancel'));
    expect(customInput.value).toBe('30');

    // Reports redirect filter: only 1 week bar rect with fill="#14b8a6", and legend includes Redirects
    await clickEl(findButton('12-Week Reports'));
    const typeSelect = container.querySelector(
      'select[aria-label="Filter by content type"]',
    ) as HTMLSelectElement;
    await setInputValue(typeSelect, 'redirect');

    const svg = container.querySelector(
      'svg[aria-label="12-Week Distractions Hidden Chart"]',
    )!;
    expect(svg.querySelectorAll('rect[fill="#14b8a6"]')).toHaveLength(1);
    expect(container.textContent).toContain('Redirects');
  });

  it('syncs editingProfile to active profile, gates editing profile switches behind Friction Lock, and warns when editing inactive profile', async () => {
    await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    await renderOptions('#controls');

    const editingSelect = container.querySelector('aside select') as HTMLSelectElement;
    expect(editingSelect.value).toBe(BUILT_IN_PROFILE_IDS.USER_MODE);
    expect(container.querySelector('[data-fl-inactive-profile-banner]')).toBeNull();

    // Toggling Hide Shorts on Home modifies User Mode directly (reflected in effective state)
    const searchInput = container.querySelector(
      'input[aria-label="Search switches"]',
    ) as HTMLInputElement;
    await setInputValue(searchInput, 'Hide Shorts on Home');
    const shortsLabel = [...container.querySelectorAll('span')].find(
      (s) => s.textContent === 'Hide Shorts on Home',
    )!;
    await clickEl(
      container.querySelector(`button[aria-labelledby="${shortsLabel.id}"]`)!,
    );
    expect(
      (await store.getEffectiveState()).rules.youtube['hide_shorts_home'],
    ).toBe(false);

    // Switching editing profile to Safe Defaults while unlocked shows inactive warning banner
    await setInputValue(editingSelect, BUILT_IN_PROFILE_IDS.DEFAULT);
    const banner = container.querySelector('[data-fl-inactive-profile-banner]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('Safe Defaults');
    expect(banner?.textContent).toContain('User Mode');

    await clickEl(findButton('Edit Active (User Mode)'));
    expect(editingSelect.value).toBe(BUILT_IN_PROFILE_IDS.USER_MODE);
    expect(container.querySelector('[data-fl-inactive-profile-banner]')).toBeNull();

    // Arm Friction Lock -> changing editing profile dropdown opens Unlock Modal instead of switching
    const pinHash = await sha256Hex('2468');
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    await setInputValue(editingSelect, BUILT_IN_PROFILE_IDS.DEFAULT);
    expect(container.querySelector('dialog[open]')).not.toBeNull();
    expect(editingSelect.value).toBe(BUILT_IN_PROFILE_IDS.USER_MODE);

    // Cancelling keeps editing profile pinned to active User Mode
    await clickEl(findButton('Cancel'));
    expect(editingSelect.value).toBe(BUILT_IN_PROFILE_IDS.USER_MODE);
  });

  it('creates custom profile from scratch with chosen starter rules and opens Controls directly', async () => {
    await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    await renderOptions('#profiles');

    await clickEl(findButton('New Profile'));
    // Defaults to "Start from scratch"
    const scratchRadio = container.querySelector(
      'input[type="radio"][value="scratch"]',
    ) as HTMLInputElement;
    expect(scratchRadio.checked).toBe(true);

    const nameInput = container.querySelector(
      '#fl-new-profile-name',
    ) as HTMLInputElement;
    await setInputValue(nameInput, 'My Scratch Profile');

    // Pick only Stop Autoplay and YouTube: Hide Shorts on Home
    const autoPlayCheckbox = [...container.querySelectorAll('label')]
      .find((l) => l.textContent?.includes('Stop Autoplay'))
      ?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    const ytShortsCheckbox = [...container.querySelectorAll('label')]
      .find((l) => l.textContent?.includes('YouTube: Hide Shorts on Home'))
      ?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await clickEl(autoPlayCheckbox);
    await clickEl(ytShortsCheckbox);

    await clickEl(findButton('Create & Customize All Switches'));

    // Jumps straight to Controls tab editing the new custom profile
    expect(container.querySelector('h1')?.textContent).toContain('Granular Controls');
    const created = Object.values(await store.getProfiles()).find(
      (p) => p.name === 'My Scratch Profile',
    )!;
    expect(created).toBeDefined();
    expect(created.visualModifiers.stopAutoplay).toBe(true);
    expect(created.rules.youtube['hide_shorts_home']).toBe(true);
    // Unchecked rules must remain OFF (not cloned from User Mode!)
    expect(created.rules.youtube['hide_comments']).toBe(false);
    expect(created.rules.linkedin['hide_news_feed']).toBe(false);
  });

  it('gates ProfilesTab Customize behind Friction Lock and shows profile name (not raw ID) on activate-after-create', async () => {
    await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    await renderOptions('#profiles');

    // Create with "Activate profile immediately" checked -> notice must show name, not custom-... ID
    await clickEl(findButton('New Profile'));
    await setInputValue(
      container.querySelector('#fl-new-profile-name') as HTMLInputElement,
      'Deep Study Plan',
    );
    const activateCheckbox = [...container.querySelectorAll('label')]
      .find((l) => l.textContent?.includes('Activate profile immediately'))
      ?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await clickEl(activateCheckbox);
    await clickEl(findButton('Create Profile'));

    const noticeText = container.querySelector('[role="status"]')?.textContent ?? '';
    expect(noticeText).toContain('Activated profile "Deep Study Plan".');
    expect(noticeText).not.toMatch(/custom-[a-f0-9]{8}/i);

    // Arm Friction Lock, then click Customize on inactive "User Mode (Focus)" card -> must open unlock modal
    const pinHash = await sha256Hex('2468');
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    await flush(40);

    const userModeCard = [...container.querySelectorAll('article')].find((el) =>
      el.textContent?.includes('User Mode (Focus)'),
    )!;
    const customizeBtn = [...userModeCard.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Customize'),
    )!;
    await clickEl(customizeBtn);

    // Stays on Profiles tab with unlock modal open
    expect(container.querySelector('h1')?.textContent).toContain('Profiles & Presets');
    const dialog = container.querySelector('dialog[open]')!;
    expect(dialog).not.toBeNull();

    // Unlock -> navigates to Controls editing User Mode
    await setInputValue(
      dialog.querySelector('input[name="pin"]') as HTMLInputElement,
      '2468',
    );
    const unlockBtn = [...dialog.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Unlock'),
    )!;
    await clickEl(unlockBtn);
    await flush(40);

    expect(container.querySelector('h1')?.textContent).toContain('Granular Controls');
    expect(
      (container.querySelector('aside select') as HTMLSelectElement).value,
    ).toBe(BUILT_IN_PROFILE_IDS.USER_MODE);
  });

  it('manages custom blocklist entries, external redirects, validation errors, and website exceptions', async () => {
    await renderOptions('#blocklist');

    expect(container.querySelector('h1')?.textContent).toContain(
      'Blocklist & Redirects',
    );

    const domainInput = container.querySelector(
      'input[name="blockDomain"]',
    ) as HTMLInputElement;
    const redirectInput = container.querySelector(
      'input[name="blockRedirect"]',
    ) as HTMLInputElement;
    const addBlockBtn = findButton('Add to Blocklist');

    // Invalid redirect URL shows validation error and does not save
    await setInputValue(domainInput, 'espn.com');
    await setInputValue(redirectInput, 'javascript:alert(1)');
    await clickEl(addBlockBtn);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'https://',
    );
    expect(await store.getBlocklist()).toHaveLength(0);

    // Valid block entry with external redirect URL persists
    await setInputValue(redirectInput, 'https://en.wikipedia.org/');
    await clickEl(addBlockBtn);
    const savedBlocks = await store.getBlocklist();
    expect(savedBlocks).toHaveLength(1);
    expect(savedBlocks[0]).toMatchObject({
      domain: 'espn.com',
      redirectUrl: 'https://en.wikipedia.org/',
      enabled: true,
    });
    expect(container.textContent).toContain('espn.com');
    expect(container.textContent).toContain('https://en.wikipedia.org/');

    // Add website exception for espn.com/scores
    const exInput = container.querySelector(
      'input[name="exceptionDomain"]',
    ) as HTMLInputElement;
    await setInputValue(exInput, 'https://www.espn.com/scores');
    await clickEl(findButton('Add Exception'));

    const savedExceptions = await store.getDomainExceptions();
    expect(savedExceptions).toHaveLength(1);
    expect(savedExceptions[0]).toMatchObject({
      domain: 'espn.com',
      pathPrefix: '/scores',
      enabled: true,
    });
    expect(container.textContent).toContain('espn.com/scores');
  });

  it('configures Blocked-Page Images preset, custom headline, and full-site block overlay toggle', async () => {
    await renderOptions('#blocklist');

    expect(container.textContent).toContain('Blocked-Page Images');

    // Select "Go Touch Grass" preset card
    const presetCard = container.querySelector(
      'button[data-fl-preset-card="touch-grass"]',
    ) as HTMLButtonElement;
    expect(presetCard).not.toBeNull();
    await clickEl(presetCard);

    // Set custom headline and save text
    const headlineInput = container.querySelector(
      'input[name="blockedHeadline"]',
    ) as HTMLInputElement;
    await setInputValue(headlineInput, 'Eyes on your goals');
    await clickEl(findButton('Save Text'));

    // Toggle "Show artwork on Block Entire Website"
    const fullSiteSwitch = container.querySelector(
      'button[aria-label="Show artwork on Block Entire Website"]',
    ) as HTMLButtonElement;
    await clickEl(fullSiteSwitch);

    const saved = (await store.getSettings()).blockedPageAppearance;
    expect(saved).toMatchObject({
      mode: 'preset',
      presetId: 'touch-grass',
      customHeadline: 'Eyes on your goals',
      showOnFullSiteBlock: true,
    });

    // Apply an external https:// image URL, then clear it with Remove URL
    const imageUrlInput = container.querySelector(
      'input[name="blockedImageUrl"]',
    ) as HTMLInputElement;
    await setInputValue(imageUrlInput, 'https://example.com/focus.png');
    await clickEl(findButton('Apply URL'));

    expect((await store.getSettings()).blockedPageAppearance).toMatchObject({
      mode: 'custom_url',
      customImageUrl: 'https://example.com/focus.png',
    });

    await clickEl(findButton('Remove URL'));

    expect((await store.getSettings()).blockedPageAppearance).toMatchObject({
      mode: 'preset',
      customImageUrl: null,
    });
  });

  it('enables Password-Protected Website Access, sets dedicated password, changes duration, and revokes active temporary unlock', async () => {
    await fakeBrowser.storage.local.set({
      'fl_bg:site_unlocks': [
        {
          domain: 'espn.com',
          unlockedAt: fixedNow.toISOString(),
          expiresAt: fixedNow.getTime() + 10 * 60_000,
        },
      ],
    });

    await renderOptions('#blocklist');

    expect(container.textContent).toContain('Password-Protected Website Access');
    expect(container.textContent).toContain('espn.com');

    // Enable gate
    await clickEl(
      container.querySelector(
        'button[aria-label="Enable On-Page Password Gate"]',
      ) as HTMLButtonElement,
    );

    // Save dedicated password
    await setInputValue(
      container.querySelector('input[name="newSitePassword"]') as HTMLInputElement,
      'focus123',
    );
    await setInputValue(
      container.querySelector('input[name="confirmSitePassword"]') as HTMLInputElement,
      'focus123',
    );
    await clickEl(findButton('Save Password'));

    // Change default unlock duration to 30m
    const siteAccessSection = container.querySelector(
      'section[aria-labelledby="fl-site-access-heading"]',
    )!;
    const btn30m = [...siteAccessSection.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === '30m',
    )!;
    await clickEl(btn30m);

    const saved = (await store.getSettings()).siteAccess;
    expect(saved).toMatchObject({
      enabled: true,
      defaultUnlockMinutes: 30,
    });
    expect(saved?.passwordHash).toMatch(/^[a-f0-9]{64}$/i);

    // Revoke active temporary unlock
    await clickEl(findButton('Re-lock Now'));
    const rawUnlocks = await fakeBrowser.storage.local.get('fl_bg:site_unlocks');
    expect(rawUnlocks['fl_bg:site_unlocks']).toEqual([]);
  });

  it('toggles Whitelist-Only Browsing Mode, warns when 0 exceptions exist, configures localhost and redirect URL', async () => {
    await renderOptions('#blocklist');

    expect(container.textContent).toContain('Whitelist-Only Browsing Mode');
    expect(
      container.querySelector('[data-fl-whitelist-zero-warning="true"]'),
    ).toBeNull();

    // Enable Whitelist-Only Mode -> zero-exceptions warning appears
    await clickEl(
      container.querySelector(
        'button[aria-label="Enable Whitelist-Only Browsing Mode"]',
      ) as HTMLButtonElement,
    );
    expect(
      container.querySelector('[data-fl-whitelist-zero-warning="true"]'),
    ).not.toBeNull();

    // Toggle localhost off
    await clickEl(
      container.querySelector(
        'button[aria-label="Allow localhost and local dev servers"]',
      ) as HTMLButtonElement,
    );

    // Invalid redirect URL shows alert and does not save
    const redirectInput = container.querySelector(
      'input[name="whitelistRedirectUrl"]',
    ) as HTMLInputElement;
    await setInputValue(redirectInput, 'javascript:alert(1)');
    await clickEl(findButton('Save Redirect'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'https://',
    );

    // Valid redirect URL saves cleanly
    await setInputValue(redirectInput, 'https://en.wikipedia.org/');
    await clickEl(findButton('Save Redirect'));

    expect((await store.getSettings()).whitelistOnlyMode).toEqual({
      enabled: true,
      allowLocalhost: false,
      redirectUrl: 'https://en.wikipedia.org/',
    });

    // Adding a Website Exception clears the zero-exceptions warning
    const exInput = container.querySelector(
      'input[name="exceptionDomain"]',
    ) as HTMLInputElement;
    await setInputValue(exInput, 'wikipedia.org');
    await clickEl(findButton('Add Exception'));
    expect(
      container.querySelector('[data-fl-whitelist-zero-warning="true"]'),
    ).toBeNull();
  });

  it('creates a Focus Schedule with browser-wide blocked domains and Whitelist-Only Mode badges', async () => {
    await renderOptions('#schedules');

    await clickEl(findButton('New Schedule'));
    await setInputValue(
      container.querySelector('input[name="scheduleName"]') as HTMLInputElement,
      'Deep Study Block',
    );
    await setInputValue(
      container.querySelector(
        'input[name="scheduleBlockedDomain"]',
      ) as HTMLInputElement,
      'espn.com',
    );
    await clickEl(findButton('Add Site'));
    await clickEl(
      container.querySelector(
        'button[aria-label="Enable Whitelist-Only Mode during schedule"]',
      ) as HTMLButtonElement,
    );
    await clickEl(findButton('Save Schedule'));

    const schedules = await store.getSchedules();
    expect(schedules).toHaveLength(1);
    expect(schedules[0]).toMatchObject({
      name: 'Deep Study Block',
      enableWhitelistOnly: true,
      blockedDomains: [{ domain: 'espn.com', matchSubdomains: true }],
    });

    expect(
      container.querySelector('[data-fl-schedule-sites-badge="true"]')?.textContent,
    ).toContain('1 blocked site');
    expect(
      container.querySelector('[data-fl-schedule-wl-badge="true"]')?.textContent,
    ).toContain('Whitelist-Only');
  });

  it('configures and runs the Pomodoro Focus Timer in Options #pomodoro', async () => {
    await renderOptions('#pomodoro');

    expect(container.textContent).toContain('Pomodoro Focus Timer');
    expect(
      container.querySelector('[data-fl-pomodoro-clock="true"]')?.textContent,
    ).toBe('25:00');

    // Switch preset to 50 / 10 and enable strict mode
    await clickEl(findButton('50 / 10'));
    await clickEl(
      container.querySelector(
        'button[aria-label="Enable strict Whitelist-Only during Pomodoro focus"]',
      ) as HTMLButtonElement,
    );
    await clickEl(findButton('Save Timer Settings'));

    const saved = (await store.getSettings()).pomodoro;
    expect(saved).toMatchObject({
      workMinutes: 50,
      shortBreakMinutes: 10,
      strictBlockDuringFocus: true,
    });
    expect(
      container.querySelector('[data-fl-pomodoro-clock="true"]')?.textContent,
    ).toBe('50:00');

    // Start Focus -> Pause -> Reset
    await clickEl(findButton('Start Focus'));
    expect(
      container.querySelector('[data-fl-pomodoro-phase="true"]')?.textContent,
    ).toContain('Focus');
    await clickEl(findButton('Pause'));
    expect(
      container.querySelector('[data-fl-pomodoro-phase="true"]')?.textContent,
    ).toContain('Paused');
    await clickEl(findButton('Reset'));
    expect(
      container.querySelector('[data-fl-pomodoro-phase="true"]')?.textContent,
    ).toContain('Idle');
  });

  it('displays Browser-Wide Usage Statistics, switches ranges, toggles tracking, and clears usage on Clear History', async () => {
    const yesterday = new Date(fixedNow.getFullYear(), fixedNow.getMonth(), fixedNow.getDate() - 10, 12, 0, 0);
    await store.recordDomainUsage('github.com', 600, true, fixedNow);
    await store.recordDomainUsage('docs.rs', 1200, true, yesterday);

    await renderOptions('#reports');

    expect(
      container.querySelector('[data-fl-web-usage-section="true"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-fl-usage-kpi="total-time"]')?.textContent,
    ).toContain('10m');
    expect(
      container.querySelector('[data-fl-top-domains="true"]')?.textContent,
    ).toContain('github.com');

    // Switch range to 12 Weeks -> includes docs.rs (30m total)
    await clickEl(findButton('12 Weeks'));
    expect(
      container.querySelector('[data-fl-usage-kpi="total-time"]')?.textContent,
    ).toContain('30m');
    expect(
      container.querySelector('[data-fl-top-domains="true"]')?.textContent,
    ).toContain('docs.rs');

    // Toggle tracking off
    await clickEl(
      container.querySelector(
        'button[aria-label="Track browser-wide website usage"]',
      ) as HTMLButtonElement,
    );
    expect((await store.getSettings()).trackBrowserWideUsage).toBe(false);

    // Clear History also clears browser-wide usage
    await clickEl(findButton('Clear History'));
    await clickEl(findButton('Confirm Clear'));
    expect(Object.keys(await store.getWebUsage())).toHaveLength(0);
  });

  it('enables Adult Content Blocking, toggles strict exceptions and SafeSearch, and saves redirect URL in #blocklist', async () => {
    await renderOptions('#blocklist');

    expect(
      container.querySelector('[data-fl-adult-content-section="true"]'),
    ).not.toBeNull();

    await clickEl(
      container.querySelector(
        'button[aria-label="Enable Adult Content Blocking"]',
      ) as HTMLButtonElement,
    );
    await clickEl(
      container.querySelector(
        'button[aria-label="Allow Website Exceptions to override adult filter"]',
      ) as HTMLButtonElement,
    );
    await clickEl(
      container.querySelector(
        'button[aria-label="Disable Incognito mode"]',
      ) as HTMLButtonElement,
    );
    expect(
      container.querySelector('[data-fl-incognito-warning="true"]'),
    ).not.toBeNull();

    const adultRedirectInput = container.querySelector(
      'input[name="adultRedirectUrl"]',
    ) as HTMLInputElement;
    await setInputValue(adultRedirectInput, 'https://en.wikipedia.org/');
    await clickEl(findButton('Save Adult Redirect'));

    await clickEl(
      container.querySelector(
        'button[aria-label="Enable smart adult page content detection"]',
      ) as HTMLButtonElement,
    );

    const saved = (await store.getSettings()).adultContent;
    expect(saved).toMatchObject({
      enabled: true,
      allowExceptions: false,
      enforceSafeSearch: true,
      blockIncognito: true,
      scanPageContent: false,
      redirectUrl: 'https://en.wikipedia.org/',
    });
  });

  it('displays Online Tracking Monitoring KPIs, tracked sites, and toggles blocking/param stripping in #tracking', async () => {
    await store.recordTrackerEventsBatch(
      [
        {
          siteDomain: 'news.example.com',
          totalDetections: 6,
          blockedDetections: 2,
          trackingParamsDetected: 3,
          byCategory: {
            advertising: 4,
            analytics: 2,
            social: 0,
            session_replay: 0,
            fingerprinting: 0,
          },
          trackerDomains: ['doubleclick.net', 'google-analytics.com'],
        },
      ],
      fixedNow,
    );

    await renderOptions('#tracking');

    expect(
      container.querySelector('[data-fl-tracking-section="true"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-fl-tracker-kpi="detections"]')?.textContent,
    ).toContain('6');
    expect(
      container.querySelector('[data-fl-tracker-kpi="params"]')?.textContent,
    ).toContain('3');
    expect(
      container.querySelector('[data-fl-tracked-sites="true"]')?.textContent,
    ).toContain('news.example.com');

    await clickEl(
      container.querySelector(
        'button[aria-label="Block detected third-party trackers"]',
      ) as HTMLButtonElement,
    );
    await clickEl(
      container.querySelector(
        'button[aria-label="Strip URL tracking parameters"]',
      ) as HTMLButtonElement,
    );

    expect((await store.getSettings()).trackingMonitor).toEqual({
      enabled: true,
      blockDetectedTrackers: true,
      stripTrackingParams: true,
    });
  });

  it('displays Blocked Threat Monitoring KPIs, recent threats, dismisses alerts, and toggles protection in #threats', async () => {
    await store.recordThreatEventsBatch(
      [
        {
          id: 'thr-1',
          timestamp: fixedNow.toISOString(),
          dateKey: '2026-12-20',
          domain: 'phishing.focuslayer.test',
          sanitizedUrl: 'https://phishing.focuslayer.test/login',
          category: 'phishing',
          severity: 'high',
          rule: 'catalog_domain',
          label: 'Known phishing domain',
          source: 'navigation',
          action: 'blocked',
        },
      ],
      fixedNow,
    );

    await renderOptions('#threats');

    expect(
      container.querySelector('[data-fl-threat-section="true"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-fl-threat-kpi="blocked"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-threat-kpi="unread"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-threat-events="true"]')?.textContent,
    ).toContain('phishing.focuslayer.test');

    await clickEl(findButton('Dismiss alerts (1)'));
    expect(
      container.querySelector('[data-fl-threat-kpi="unread"]')?.textContent,
    ).toContain('0');

    await clickEl(
      container.querySelector(
        'button[aria-label="Allow domain exceptions for threats"]',
      ) as HTMLButtonElement,
    );
    expect((await store.getSettings()).threatProtection?.allowExceptions).toBe(
      false,
    );
  });

  it('displays Suspicious Email Monitoring KPIs, trusted senders, dismisses alerts, and trusts domain in #email', async () => {
    await store.recordEmailAlert(
      {
        id: 'em-ui-1',
        fingerprint: 'em-12345678',
        timestamp: fixedNow.toISOString(),
        dateKey: '2026-12-20',
        provider: 'gmail',
        senderDomain: 'phish.example',
        senderMasked: 'a***@phish.example',
        subjectPreview: 'Verify your account',
        riskLevel: 'high',
        score: 85,
        reasons: ['Possible PayPal impersonation from phish.example'],
        suspiciousLinkCount: 1,
        dangerousAttachmentCount: 0,
      },
      fixedNow,
    );

    await renderOptions('#email');

    expect(
      container.querySelector('[data-fl-email-section="true"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-fl-email-kpi="flagged"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-email-kpi="high-risk"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-email-events="true"]')?.textContent,
    ).toContain('a***@phish.example');

    await clickEl(findButton('Dismiss alerts (1)'));
    expect(
      container.querySelector('[data-fl-email-kpi="unread"]')?.textContent,
    ).toContain('0');

    await clickEl(findButton('Trust domain'));
    expect(
      (await store.getSettings()).emailMonitor?.trustedSenderDomains,
    ).toContain('phish.example');
  });

  it('displays Personal Information Leak Monitoring KPIs, breach audit, password hygiene check, dismisses alerts, and trusts site in #pii', async () => {
    await store.recordDomainUsage('dropbox.com', 120, true, fixedNow);
    await store.recordPiiLeak(
      {
        id: 'pii-ui-1',
        fingerprint: 'pii_12345678',
        timestamp: fixedNow.toISOString(),
        dateKey: '2026-12-20',
        domain: 'untrusted.example',
        leakType: 'credit_card',
        severity: 'high',
        source: 'clipboard_paste',
        label: 'Payment card number detected (Luhn verified)',
        redactedPreview: '****-****-****-4242',
      },
      fixedNow,
    );

    await renderOptions('#pii');

    expect(
      container.querySelector('[data-fl-pii-section="true"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-fl-pii-kpi="events"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-pii-kpi="high-risk"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-pii-kpi="breaches"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-pii-events="true"]')?.textContent,
    ).toContain('****-****-****-4242');

    await clickEl(findButton('Dismiss alerts (1)'));
    expect(
      container.querySelector('[data-fl-pii-kpi="unread"]')?.textContent,
    ).toContain('0');

    await clickEl(findButton('Trust site'));
    expect(
      (await store.getSettings()).piiMonitor?.trustedDomains,
    ).toContain('untrusted.example');

    const removeTrustedBtn = container.querySelector(
      'button[aria-label="Remove trusted PII site untrusted.example"]',
    ) as HTMLButtonElement | null;
    expect(removeTrustedBtn).not.toBeNull();
    await clickEl(removeTrustedBtn!);
    expect(
      (await store.getSettings()).piiMonitor?.trustedDomains,
    ).not.toContain('untrusted.example');
  });

  it('renders Security Dashboard at #security with posture, KPIs, 6 shields, unified timeline, filters, quick toggle, and dismiss all alerts', async () => {
    await store.recordDomainUsage('dropbox.com', 90, true, fixedNow);
    await store.recordTrackerEventsBatch(
      [
        {
          siteDomain: 'news.example',
          totalDetections: 3,
          blockedDetections: 1,
          trackingParamsDetected: 1,
          byCategory: {
            advertising: 2,
            analytics: 1,
            social: 0,
            session_replay: 0,
            fingerprinting: 0,
          },
          trackerDomains: ['doubleclick.net'],
        },
      ],
      fixedNow,
    );
    await store.recordThreatEventsBatch(
      [
        {
          id: 'sd-t1',
          timestamp: '2026-12-20T09:00:00.000Z',
          dateKey: '2026-12-20',
          domain: 'phish.example',
          sanitizedUrl: 'https://phish.example/',
          category: 'phishing',
          severity: 'high',
          rule: 'catalog_domain',
          label: 'Phishing site blocked',
          source: 'navigation',
          action: 'blocked',
        },
      ],
      fixedNow,
    );
    await store.recordEmailAlert(
      {
        id: 'sd-e1',
        fingerprint: 'em_sd_1',
        timestamp: '2026-12-20T09:30:00.000Z',
        dateKey: '2026-12-20',
        provider: 'gmail',
        senderDomain: 'spoof.example',
        senderMasked: 'a***@spoof.example',
        subjectPreview: 'Urgent password reset',
        riskLevel: 'medium',
        score: 45,
        reasons: ['Spoofed display name'],
        suspiciousLinkCount: 1,
        dangerousAttachmentCount: 0,
      },
      fixedNow,
    );
    await store.recordPiiLeak(
      {
        id: 'sd-p1',
        fingerprint: 'pii_sd_1',
        timestamp: '2026-12-20T10:00:00.000Z',
        dateKey: '2026-12-20',
        domain: 'form.example',
        leakType: 'credit_card',
        severity: 'high',
        source: 'clipboard_paste',
        label: 'Payment card pasted',
        redactedPreview: '****-****-****-4242',
      },
      fixedNow,
    );

    await renderOptions('#security');

    expect(container.querySelector('nav')?.textContent).toContain(
      'Security Dashboard',
    );
    expect(container.querySelector('h1')?.textContent).toContain(
      'Security Dashboard',
    );
    expect(
      container.querySelector('[data-fl-security-posture="true"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-fl-security-kpi="threats"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-security-kpi="trackers"]')?.textContent,
    ).toContain('3');
    expect(
      container.querySelector('[data-fl-security-kpi="emails"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelector('[data-fl-security-kpi="pii"]')?.textContent,
    ).toContain('1');
    expect(
      container.querySelectorAll('[data-fl-shield-card]').length,
    ).toBe(6);

    const timelineItems = () =>
      container.querySelectorAll('[data-fl-timeline-kind]');
    expect(timelineItems().length).toBe(3);

    await clickEl(findButton('Emails'));
    expect(timelineItems().length).toBe(1);
    expect(timelineItems()[0]?.getAttribute('data-fl-timeline-kind')).toBe(
      'email',
    );

    await clickEl(findButton('All'));
    expect(timelineItems().length).toBe(3);

    await clickEl(
      container.querySelector(
        'button[aria-label="Toggle Tracking Shield"]',
      ) as HTMLButtonElement,
    );
    expect((await store.getSettings()).trackingMonitor?.enabled).toBe(false);

    await clickEl(findButton('Dismiss all alerts (3)'));
    expect((await store.getThreatLog()).lastAcknowledgedAt).not.toBeNull();
    expect((await store.getEmailAlertLog()).lastAcknowledgedAt).not.toBeNull();
    expect((await store.getPiiLeakLog()).lastAcknowledgedAt).not.toBeNull();

    // Deep-link Configure button navigates to Reports and exposes all 4 anchor IDs
    const threatCard = container.querySelector('[data-fl-shield-card="threats"]');
    const configureBtn = Array.from(
      threatCard?.querySelectorAll('button') ?? [],
    ).find((b) => b.textContent?.includes('Configure'));
    expect(configureBtn).toBeDefined();
    await clickEl(configureBtn!);
    expect(container.querySelector('#tracking')).not.toBeNull();
    expect(container.querySelector('#threats')).not.toBeNull();
    expect(container.querySelector('#email')).not.toBeNull();
    expect(container.querySelector('#pii')).not.toBeNull();
  });

  it('configures standalone Incognito-Mode Blocking at #incognito inside Friction Locks', async () => {
    const scrollSpy = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    try {
      await renderOptions('#incognito');

      expect(container.querySelector('h1')?.textContent).toContain(
        'Friction Locks',
      );
      expect(
        container.querySelector('[data-fl-incognito-section="true"]'),
      ).not.toBeNull();
      expect(scrollSpy).toHaveBeenCalled();
      expect(
        container.querySelector('[data-fl-incognito-permission-warning="true"]'),
      ).not.toBeNull();
      expect(
        container.querySelector('[data-fl-incognito-adult-override="true"]'),
      ).toBeNull();

      await clickEl(
        container.querySelector(
          'button[aria-label="Enable Incognito-Mode Blocking"]',
        ) as HTMLButtonElement,
      );
      await clickEl(findButton('Show Blocked Page'));
      await clickEl(
        container.querySelector(
          'button[aria-label="Enforce Incognito blocking during schedules only"]',
        ) as HTMLButtonElement,
      );

      const saved = (await store.getSettings()).incognitoBlocking;
      expect(saved?.enabled).toBe(true);
      expect(saved?.mode).toBe('block_page');
      expect(saved?.blockDuringSchedulesOnly).toBe(true);
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('shows the Adult Content override callout on #incognito when Adult Content blocks Incognito', async () => {
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      adultContent: {
        ...(settings.adultContent ?? {
          enabled: false,
          blockAdultDomains: true,
          blockAdultTlds: true,
          blockExplicitKeywords: true,
          enforceSafeSearch: true,
          allowExceptions: false,
          redirectUrl: null,
          blockIncognito: false,
          scanPageContent: true,
        }),
        enabled: true,
        blockIncognito: true,
      },
    });
    await renderOptions('#incognito');
    expect(
      container.querySelector('[data-fl-incognito-adult-override="true"]'),
    ).not.toBeNull();
  });

  it('configures Uninstall Prevention & Tamper Protection and switches policy generator targets at #tamper', async () => {
    await store.recordTamperAttempt(
      {
        id: 'tp-ui-1',
        timestamp: fixedNow.toISOString(),
        dateKey: '2026-12-20',
        category: 'extensions_page',
        targetLabel: 'Browser Extensions Page',
        sanitizedUrl: 'chrome://extensions',
      },
      fixedNow,
    );

    const scrollSpy = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    try {
      await renderOptions('#tamper');

      expect(
        container.querySelector('[data-fl-tamper-section="true"]'),
      ).not.toBeNull();
      expect(scrollSpy).toHaveBeenCalled();
      expect(
        container.querySelector('[data-fl-tamper-attempts="true"]')?.textContent,
      ).toContain('chrome://extensions');

      await clickEl(
        container.querySelector(
          'button[aria-label="Enable Uninstall Prevention & Tamper Protection"]',
        ) as HTMLButtonElement,
      );
      await clickEl(
        container.querySelector(
          'button[aria-label="Guard browser flags and reset pages"]',
        ) as HTMLButtonElement,
      );

      const saved = (await store.getSettings()).tamperProtection;
      expect(saved?.enabled).toBe(true);
      expect(saved?.blockDeveloperToolsPages).toBe(true);

      await clickEl(findButton('Firefox'));
      const policyText = (
        container.querySelector(
          'textarea[aria-label="Generated uninstall lock policy"]',
        ) as HTMLTextAreaElement
      ).value;
      expect(policyText).toContain('focuslayer@focuslayer.dev');
      expect(policyText).toContain('"locked": true');
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('configures Cross-Device Settings Sync, pushes, pulls, and clears cloud backup at #sync', async () => {
    const syncData = new Map<string, unknown>();
    const syncArea = {
      async get(keys?: string | string[] | null) {
        if (keys === undefined || keys === null) {
          return Object.fromEntries(syncData.entries());
        }
        const list = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of list) {
          if (syncData.has(k)) out[k] = structuredClone(syncData.get(k));
        }
        return out;
      },
      async set(items: Record<string, unknown>) {
        for (const [k, v] of Object.entries(items)) {
          syncData.set(k, structuredClone(v));
        }
      },
      async remove(keys: string | string[]) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) syncData.delete(k);
      },
    };
    const { createSyncEngine } = await import(
      '../../../src/background/syncEngine.ts'
    );
    const syncEngine = createSyncEngine({
      store,
      syncArea,
      now: () => fixedNow,
    });
    unsubRouter?.();
    unsubRouter = registerBackgroundMessageRouter({
      store,
      analytics: createAnalyticsEngine({ store }),
      scheduler: createFocusScheduler({
        store,
        storageArea: fakeBrowser.storage.local,
      }),
      timeTracker: createTimeTracker({
        store,
        storageArea: fakeBrowser.storage.local,
      }),
      syncEngine,
      storageArea: fakeBrowser.storage.local,
      now: () => fixedNow,
      broadcastState: async (state) => {
        await broadcastToRuntime('STATE_UPDATED', { effectiveState: state });
      },
    });

    await renderOptions('#sync');

    expect(
      container.querySelector('[data-fl-sync-section="true"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-fl-sync-status="true"]')?.textContent,
    ).toContain('No cloud backup');

    await clickEl(
      container.querySelector(
        'button[aria-label="Enable Cross-Device Browser Sync"]',
      ) as HTMLButtonElement,
    );
    expect((await store.getSettings()).syncConfig?.enabled).toBe(true);

    await clickEl(findButton('Push to Browser Sync'));
    await flush(60);
    expect(
      container.querySelector('[data-fl-sync-status="true"]')?.textContent,
    ).toContain('Cloud backup:');

    await clickEl(findButton('Pull & Restore'));
    await flush(60);
    expect((await store.getSettings()).syncConfig?.lastSyncDirection).toBe(
      'pull',
    );

    await clickEl(findButton('Clear Cloud Copy'));
    await flush(60);
    expect(
      container.querySelector('[data-fl-sync-status="true"]')?.textContent,
    ).toContain('No cloud backup');
  });
});
