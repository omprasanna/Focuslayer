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
import { OptionsApp } from '../App.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('OptionsApp', () => {
  const fixedNow = new Date(2026, 11, 20, 10, 30, 0);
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

  function findButton(text: string): HTMLButtonElement {
    const match = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(text),
    );
    if (!match) throw new Error(`Button containing "${text}" not found`);
    return match;
  }

  beforeEach(async () => {
    fakeBrowser.reset();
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

  it('renders all 7 sidebar tabs and routes hash aliases to Step 10 placeholder tabs', async () => {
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
    expect(container.textContent).toContain('Coming in Step 10');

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
});
