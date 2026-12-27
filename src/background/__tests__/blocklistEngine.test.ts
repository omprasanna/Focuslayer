import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStorageStore } from '../../storage/store.ts';
import type { CustomBlockEntry, DomainExceptionEntry } from '../../types/index.ts';
import {
  DNR_ADULT_BLOCK_ID_END,
  DNR_ADULT_BLOCK_ID_START,
  DNR_ADULT_DOMAINS_RULE_ID,
  DNR_ADULT_KEYWORD_RULE_ID,
  DNR_ADULT_TLD_RULE_ID,
  DNR_CUSTOM_BLOCK_ID_START,
  DNR_DOMAIN_EXCEPTION_ID_START,
  DNR_PRIORITY_ADULT_BLOCK,
  DNR_PRIORITY_ADULT_STRICT,
  DNR_PRIORITY_CUSTOM_BLOCK,
  DNR_PRIORITY_DOMAIN_EXCEPTION,
  DNR_PRIORITY_SAFESEARCH,
  DNR_PRIORITY_SCHEDULED_BLOCK,
  DNR_PRIORITY_TEMP_UNLOCK,
  DNR_PRIORITY_THREAT_BLOCK,
  DNR_PRIORITY_THREAT_STRICT,
  DNR_PRIORITY_TRACKER_BLOCK,
  DNR_PRIORITY_TRACKER_PARAMS,
  DNR_PRIORITY_WHITELIST_ONLY,
  DNR_PRIORITY_WHITELIST_ONLY_ALLOW,
  DNR_SAFESEARCH_ID_START,
  DNR_SCHEDULED_BLOCK_ID_END,
  DNR_SCHEDULED_BLOCK_ID_START,
  DNR_TEMP_UNLOCK_ID_START,
  DNR_THREAT_BLOCK_ID_END,
  DNR_THREAT_BLOCK_ID_START,
  DNR_THREAT_CRYPTOMINER_MAIN_RULE_ID,
  DNR_THREAT_CRYPTOMINER_SUB_RULE_ID,
  DNR_THREAT_MALWARE_RULE_ID,
  DNR_THREAT_PHISHING_RULE_ID,
  DNR_THREAT_SCAM_RULE_ID,
  DNR_THREAT_URL_RULE_ID_START,
  DNR_TRACKER_DOMAINS_RULE_ID,
  DNR_TRACKER_PARAMS_RULE_ID,
  DNR_WHITELIST_ONLY_ALLOW_END,
  DNR_WHITELIST_ONLY_ALLOW_START,
  DNR_WHITELIST_ONLY_CATCHALL_ID,
  buildDnrRules,
  createBlocklistEngine,
  type AlarmsApiLike,
  type DnrApiLike,
  type TabsApiLike,
  type WindowsApiLike,
} from '../blocklistEngine.ts';
import { ALARM_SITE_UNLOCK_EXPIRY } from '../constants.ts';

const NOW_ISO = '2026-12-25T10:00:00.000Z';

describe('blocklistEngine', () => {
  let store: ReturnType<typeof createStorageStore>;

  beforeEach(async () => {
    fakeBrowser.reset();
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date(NOW_ISO));
  });

  it('builds allow rules at higher priority, urlFilter/regexFilter conditions, external redirects, and loop fallbacks', () => {
    const blocklist: CustomBlockEntry[] = [
      {
        id: 'b-sub',
        domain: 'espn.com',
        matchSubdomains: true,
        redirectUrl: null,
        label: 'Sports',
        enabled: true,
        createdAt: NOW_ISO,
      },
      {
        id: 'b-exact',
        domain: 'news.ycombinator.com',
        matchSubdomains: false,
        redirectUrl: 'https://en.wikipedia.org/',
        enabled: true,
        createdAt: NOW_ISO,
      },
      {
        id: 'b-loop',
        domain: 'loop.example.com',
        matchSubdomains: true,
        redirectUrl: 'https://sub.loop.example.com/home',
        enabled: true,
        createdAt: NOW_ISO,
      },
      {
        id: 'b-disabled',
        domain: 'disabled.example.com',
        matchSubdomains: true,
        redirectUrl: null,
        enabled: false,
        createdAt: NOW_ISO,
      },
    ];
    const exceptions: DomainExceptionEntry[] = [
      {
        id: 'e-scores',
        domain: 'espn.com',
        pathPrefix: '/scores',
        matchSubdomains: true,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ];

    const rules = buildDnrRules(blocklist, exceptions, false);
    expect(rules).toHaveLength(4); // 1 exception + 3 enabled blocks

    const allowRule = rules.find((r) => r.id === DNR_DOMAIN_EXCEPTION_ID_START)!;
    expect(allowRule.priority).toBe(DNR_PRIORITY_DOMAIN_EXCEPTION);
    expect(allowRule.action.type).toBe('allow');
    expect(allowRule.condition.regexFilter).toContain('/scores');

    const subBlock = rules.find((r) => r.id === DNR_CUSTOM_BLOCK_ID_START)!;
    expect(subBlock.priority).toBe(DNR_PRIORITY_CUSTOM_BLOCK);
    expect(subBlock.condition.urlFilter).toBe('||espn.com^');
    expect(subBlock.action.redirect?.extensionPath).toContain('/blocked.html?');
    expect(subBlock.action.redirect?.extensionPath).toContain('domain=espn.com');

    const exactBlock = rules.find((r) => r.id === DNR_CUSTOM_BLOCK_ID_START + 1)!;
    expect(exactBlock.condition.regexFilter).toBeTruthy();
    expect(exactBlock.action.redirect?.url).toBe('https://en.wikipedia.org/');

    const loopBlock = rules.find((r) => r.id === DNR_CUSTOM_BLOCK_ID_START + 2)!;
    expect(loopBlock.action.redirect?.extensionPath).toContain('/blocked.html?');
    expect(loopBlock.action.redirect?.url).toBeUndefined();

    // Paused clears all generated rules
    expect(buildDnrRules(blocklist, exceptions, true)).toEqual([]);
  });

  it('syncs dynamic DNR rules cleanly without touching unmanaged rule IDs and redirects open/updated tabs', async () => {
    const dnrRules: Browser.declarativeNetRequest.Rule[] = [
      {
        id: 42, // unmanaged rule outside 10000..24999
        priority: 1,
        action: { type: 'allow' },
        condition: { urlFilter: '||keep.example^', resourceTypes: ['main_frame'] },
      },
      {
        id: DNR_CUSTOM_BLOCK_ID_START,
        priority: 10,
        action: { type: 'block' },
        condition: { urlFilter: '||old.example^', resourceTypes: ['main_frame'] },
      },
    ];

    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => [...dnrRules]),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
        const removeSet = new Set(removeRuleIds);
        const remaining = dnrRules.filter((r) => !removeSet.has(r.id));
        dnrRules.length = 0;
        dnrRules.push(...remaining, ...addRules);
      }),
    };

    const tabsApi: TabsApiLike = {
      query: vi.fn(async () => [
        { id: 1, url: 'https://www.espn.com/nba' } as Browser.tabs.Tab,
        { id: 2, url: 'https://espn.com/scores' } as Browser.tabs.Tab,
        { id: 3, url: 'https://allowed.example.com/' } as Browser.tabs.Tab,
      ]),
      update: vi.fn(async () => undefined),
    };

    await store.saveBlocklist([
      {
        id: 'b1',
        domain: 'espn.com',
        matchSubdomains: true,
        redirectUrl: 'https://en.wikipedia.org/',
        enabled: true,
        createdAt: NOW_ISO,
      },
    ]);
    await store.saveDomainExceptions([
      {
        id: 'e1',
        domain: 'espn.com',
        pathPrefix: '/scores',
        matchSubdomains: true,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ]);

    const engine = createBlocklistEngine({
      store,
      dnrApi,
      tabsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
    });

    await engine.syncRules();

    // Unmanaged rule 42 preserved; stale rule 10000 replaced
    expect(dnrRules.some((r) => r.id === 42)).toBe(true);
    expect(dnrRules.some((r) => r.id === DNR_DOMAIN_EXCEPTION_ID_START)).toBe(true);
    expect(dnrRules.some((r) => r.id === DNR_CUSTOM_BLOCK_ID_START)).toBe(true);

    // Only tab 1 redirected (tab 2 exempted by /scores, tab 3 unrelated)
    expect(tabsApi.update).toHaveBeenCalledTimes(1);
    expect(tabsApi.update).toHaveBeenCalledWith(1, {
      url: 'https://en.wikipedia.org/',
    });

    // handleTabUpdated also enforces SPA navigations
    const didRedirect = await engine.handleTabUpdated(5, {
      url: 'https://m.espn.com/nfl',
    });
    expect(didRedirect).toBe(true);
    expect(tabsApi.update).toHaveBeenCalledWith(5, {
      url: 'https://en.wikipedia.org/',
    });

    // Pausing removes all managed DNR rules cleanly
    await store.setPaused(true);
    await engine.syncRules();
    expect(dnrRules.map((r) => r.id)).toEqual([42]);
  });

  it('assigns higher DNR priority to specific path/exact block rules than broad rules and skips non-navigation tab updates', async () => {
    const blocklist: CustomBlockEntry[] = [
      {
        id: 'broad',
        domain: 'espn.com',
        matchSubdomains: true,
        redirectUrl: 'https://en.wikipedia.org/',
        enabled: true,
        createdAt: NOW_ISO,
      },
      {
        id: 'exact',
        domain: 'espn.com',
        matchSubdomains: false,
        redirectUrl: 'https://docs.example.com/',
        enabled: true,
        createdAt: NOW_ISO,
      },
      {
        id: 'path',
        domain: 'espn.com',
        pathPrefix: '/fantasy',
        matchSubdomains: true,
        redirectUrl: 'https://calendar.google.com/',
        enabled: true,
        createdAt: NOW_ISO,
      },
    ];
    const rules = buildDnrRules(blocklist, [], false);
    const broadRule = rules.find((r) => r.id === DNR_CUSTOM_BLOCK_ID_START)!;
    const exactRule = rules.find((r) => r.id === DNR_CUSTOM_BLOCK_ID_START + 1)!;
    const pathRule = rules.find((r) => r.id === DNR_CUSTOM_BLOCK_ID_START + 2)!;

    expect(pathRule.priority).toBeGreaterThan(exactRule.priority ?? 0);
    expect(exactRule.priority).toBeGreaterThan(broadRule.priority ?? 0);
    expect(pathRule.priority).toBeLessThan(DNR_PRIORITY_DOMAIN_EXCEPTION);

    await store.saveBlocklist(blocklist);
    const getSettingsSpy = vi.spyOn(store, 'getSettings');
    const tabsApi: TabsApiLike = {
      query: vi.fn(async () => []),
      update: vi.fn(async () => undefined),
    };
    const engine = createBlocklistEngine({
      store,
      dnrApi: null,
      tabsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
    });

    const beforeCalls = getSettingsSpy.mock.calls.length;
    // Non-navigation updates (complete / title change with tab.url) must not read storage or redirect
    expect(
      await engine.handleTabUpdated(9, { status: 'complete' }, {
        id: 9,
        url: 'https://espn.com/nba',
      } as Browser.tabs.Tab),
    ).toBe(false);
    expect(
      await engine.handleTabUpdated(9, {}, {
        id: 9,
        url: 'https://espn.com/nba',
      } as Browser.tabs.Tab),
    ).toBe(false);
    expect(getSettingsSpy.mock.calls.length).toBe(beforeCalls);
    expect(tabsApi.update).not.toHaveBeenCalled();

    // Loading status with tab.url still enforces redirects
    expect(
      await engine.handleTabUpdated(9, { status: 'loading' }, {
        id: 9,
        url: 'https://espn.com/nba',
      } as Browser.tabs.Tab),
    ).toBe(true);
    expect(tabsApi.update).toHaveBeenCalledTimes(1);
  });

  it('builds priority-150 temp-unlock DNR rules, schedules expiry alarm, and re-blocks open tabs on revoke/expiry', async () => {
    let clockMs = Date.parse(NOW_ISO);
    const dnrRules: Browser.declarativeNetRequest.Rule[] = [];
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => [...dnrRules]),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
        const removeSet = new Set(removeRuleIds);
        const remaining = dnrRules.filter((r) => !removeSet.has(r.id));
        dnrRules.length = 0;
        dnrRules.push(...remaining, ...addRules);
      }),
    };
    const tabsApi: TabsApiLike = {
      query: vi.fn(async () => [
        { id: 10, url: 'https://www.espn.com/nba' } as Browser.tabs.Tab,
      ]),
      update: vi.fn(async () => undefined),
    };
    const alarmsApi: AlarmsApiLike = {
      create: vi.fn(async () => undefined),
      clear: vi.fn(async () => true),
    };

    await store.saveBlocklist([
      {
        id: 'b-espn',
        domain: 'espn.com',
        matchSubdomains: true,
        redirectUrl: null,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ]);

    const engine = createBlocklistEngine({
      store,
      storageArea: fakeBrowser.storage.local,
      dnrApi,
      tabsApi,
      alarmsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(clockMs),
    });

    await engine.grantTempUnlock({
      domain: 'espn.com',
      unlockedAt: NOW_ISO,
      expiresAt: clockMs + 5 * 60_000,
    });

    const unlockRule = dnrRules.find((r) => r.id === DNR_TEMP_UNLOCK_ID_START)!;
    expect(unlockRule.priority).toBe(DNR_PRIORITY_TEMP_UNLOCK);
    expect(unlockRule.action.type).toBe('allow');
    expect(alarmsApi.create).toHaveBeenCalledWith(ALARM_SITE_UNLOCK_EXPIRY, {
      when: clockMs + 5 * 60_000,
    });
    expect(tabsApi.update).not.toHaveBeenCalled();

    // Advance past expiry -> handleExpiryAlarm prunes unlock & re-redirects tab 10
    clockMs += 6 * 60_000;
    const remaining = await engine.handleExpiryAlarm();
    expect(remaining).toHaveLength(0);
    expect(dnrRules.some((r) => r.id === DNR_TEMP_UNLOCK_ID_START)).toBe(false);
    expect(tabsApi.update).toHaveBeenCalledWith(10, {
      url: expect.stringContaining('/blocked.html?domain=espn.com'),
    });

    // Grant again, then revoke manually -> immediately re-locks & clears alarm
    (tabsApi.update as ReturnType<typeof vi.fn>).mockClear();
    await engine.grantTempUnlock({
      domain: 'espn.com',
      unlockedAt: new Date(clockMs).toISOString(),
      expiresAt: clockMs + 15 * 60_000,
    });
    await engine.revokeTempUnlock('espn.com');
    expect(dnrRules.some((r) => r.id === DNR_TEMP_UNLOCK_ID_START)).toBe(false);
    expect(alarmsApi.clear).toHaveBeenCalledWith(ALARM_SITE_UNLOCK_EXPIRY);
    expect(tabsApi.update).toHaveBeenCalledTimes(1);
  });

  it('builds Whitelist-Only DNR catch-all and allow rules, enforces open tabs, and cleans up on disable/pause', async () => {
    const wlRules = buildDnrRules(
      [],
      [
        {
          id: 'e-wiki',
          domain: 'wikipedia.org',
          matchSubdomains: true,
          enabled: true,
          createdAt: NOW_ISO,
        },
      ],
      false,
      [],
      Date.parse(NOW_ISO),
      {
        enabled: true,
        allowLocalhost: true,
        redirectUrl: 'https://focus.example.org/',
      },
    );

    const catchAll = wlRules.find((r) => r.id === DNR_WHITELIST_ONLY_CATCHALL_ID)!;
    expect(catchAll).toBeDefined();
    expect(catchAll.priority).toBe(DNR_PRIORITY_WHITELIST_ONLY);
    expect(catchAll.condition.regexFilter).toBe('^https?://');
    expect(catchAll.action.redirect?.url).toBe('https://focus.example.org/');

    const allowBand = wlRules.filter(
      (r) =>
        r.id >= DNR_WHITELIST_ONLY_ALLOW_START &&
        r.id <= DNR_WHITELIST_ONLY_ALLOW_END,
    );
    expect(allowBand.every((r) => r.priority === DNR_PRIORITY_WHITELIST_ONLY_ALLOW)).toBe(true);
    expect(allowBand.some((r) => r.condition.urlFilter === '||localhost^')).toBe(true);
    expect(allowBand.some((r) => r.condition.urlFilter === '||127.0.0.1^')).toBe(true);
    expect(allowBand.some((r) => r.condition.regexFilter?.includes('\\[::1\\]'))).toBe(true);
    expect(allowBand.some((r) => r.condition.regexFilter?.includes('focus\\.example\\.org'))).toBe(true);

    // Custom blocklist entry redirecting to a non-whitelisted URL falls back to blocked.html
    const wlWithBlockRules = buildDnrRules(
      [
        {
          id: 'b-reddit',
          domain: 'reddit.com',
          matchSubdomains: true,
          redirectUrl: 'https://unlisted.example.com/',
          enabled: true,
          createdAt: NOW_ISO,
        },
      ],
      [],
      false,
      [],
      Date.parse(NOW_ISO),
      {
        enabled: true,
        allowLocalhost: true,
        redirectUrl: null,
      },
    );
    const redditRule = wlWithBlockRules.find((r) => r.action.redirect?.extensionPath?.includes('reddit.com'));
    expect(redditRule).toBeDefined();
    expect(redditRule?.action.redirect?.url).toBeUndefined();

    // Syncing and enforcing open tabs with no external redirectUrl sends ?domain=...&reason=whitelist_only
    const dnrRules: Browser.declarativeNetRequest.Rule[] = [];
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => [...dnrRules]),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
        const removeSet = new Set(removeRuleIds);
        const remaining = dnrRules.filter((r) => !removeSet.has(r.id));
        dnrRules.length = 0;
        dnrRules.push(...remaining, ...addRules);
      }),
    };
    const tabsApi: TabsApiLike = {
      query: vi.fn(async () => [
        { id: 1, url: 'https://news.example.com/front' } as Browser.tabs.Tab,
        { id: 2, url: 'https://en.wikipedia.org/wiki/Focus' } as Browser.tabs.Tab,
        { id: 3, url: 'http://localhost:3000/' } as Browser.tabs.Tab,
        { id: 4, url: 'chrome-extension://test-id/options.html' } as Browser.tabs.Tab,
      ]),
      update: vi.fn(async () => undefined),
    };

    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      whitelistOnlyMode: {
        enabled: true,
        allowLocalhost: true,
        redirectUrl: null,
      },
    });
    await store.saveDomainExceptions([
      {
        id: 'e-wiki',
        domain: 'wikipedia.org',
        matchSubdomains: true,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ]);

    const engine = createBlocklistEngine({
      store,
      dnrApi,
      tabsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(NOW_ISO),
    });

    await engine.syncRules();

    expect(dnrRules.some((r) => r.id === DNR_WHITELIST_ONLY_CATCHALL_ID)).toBe(true);
    expect(tabsApi.update).toHaveBeenCalledTimes(1);
    expect(tabsApi.update).toHaveBeenCalledWith(1, {
      url: 'chrome-extension://test-id/blocked.html?domain=news.example.com&reason=whitelist_only',
    });

    // Disabling Whitelist-Only Mode removes all 30_000..30_010 rules
    await store.saveSettings({
      ...(await store.getSettings()),
      whitelistOnlyMode: {
        enabled: false,
        allowLocalhost: true,
        redirectUrl: null,
      },
    });
    await engine.syncRules();
    expect(
      dnrRules.some(
        (r) =>
          r.id === DNR_WHITELIST_ONLY_CATCHALL_ID ||
          (r.id >= DNR_WHITELIST_ONLY_ALLOW_START &&
            r.id <= DNR_WHITELIST_ONLY_ALLOW_END),
      ),
    ).toBe(false);
  });

  it('emits scheduled browser-wide DNR rules during active schedule window and removes them when the window ends', async () => {
    const built = buildDnrRules(
      [],
      [
        {
          id: 'e-wiki',
          domain: 'wikipedia.org',
          matchSubdomains: true,
          enabled: true,
          createdAt: NOW_ISO,
        },
      ],
      false,
      [],
      Date.parse(NOW_ISO),
      undefined,
      {
        scheduleName: 'Deep Work',
        blockedDomains: [
          {
            domain: 'espn.com',
            matchSubdomains: true,
            redirectUrl: null,
          },
          {
            domain: 'netflix.com',
            pathPrefix: '/browse',
            matchSubdomains: true,
            redirectUrl: 'https://en.wikipedia.org/',
          },
          {
            domain: 'reddit.com',
            matchSubdomains: true,
            redirectUrl: 'https://unlisted.example.org/',
          },
        ],
        enableWhitelistOnly: true,
      },
    );

    const sched0 = built.find((r) => r.id === DNR_SCHEDULED_BLOCK_ID_START)!;
    const sched1 = built.find((r) => r.id === DNR_SCHEDULED_BLOCK_ID_START + 1)!;
    const sched2 = built.find((r) => r.id === DNR_SCHEDULED_BLOCK_ID_START + 2)!;
    expect(sched0).toBeDefined();
    expect(sched0.priority).toBe(DNR_PRIORITY_SCHEDULED_BLOCK);
    expect(sched0.action.redirect?.extensionPath).toContain('reason=scheduled_block');
    expect(sched0.action.redirect?.extensionPath).toContain('schedule=Deep+Work');
    expect(sched1.action.redirect?.url).toBe('https://en.wikipedia.org/');
    expect(sched2.action.redirect?.url).toBeUndefined();
    expect(sched2.action.redirect?.extensionPath).toContain('reason=scheduled_block');

    const catchAll = built.find((r) => r.id === DNR_WHITELIST_ONLY_CATCHALL_ID)!;
    expect(catchAll.action.redirect?.extensionPath).toContain('reason=whitelist_only');
    expect(catchAll.action.redirect?.extensionPath).toContain('schedule=Deep+Work');

    // End-to-end sync during and after schedule window (Sunday 09:00-11:00)
    let clockDate = new Date(2026, 11, 20, 9, 30, 0);
    const dnrRules: Browser.declarativeNetRequest.Rule[] = [];
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => [...dnrRules]),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
        const removeSet = new Set(removeRuleIds);
        const remaining = dnrRules.filter((r) => !removeSet.has(r.id));
        dnrRules.length = 0;
        dnrRules.push(...remaining, ...addRules);
      }),
    };
    const tabsApi: TabsApiLike = {
      query: vi.fn(async () => [
        { id: 1, url: 'https://www.espn.com/nba' } as Browser.tabs.Tab,
        { id: 2, url: 'https://en.wikipedia.org/' } as Browser.tabs.Tab,
      ]),
      update: vi.fn(async () => undefined),
    };

    await store.upsertSchedule({
      id: 'sched-bw',
      name: 'Deep Work',
      profileId: 'default',
      daysOfWeek: [0],
      startTime: '09:00',
      endTime: '11:00',
      enabled: true,
      blockedDomains: [
        {
          domain: 'espn.com',
          matchSubdomains: true,
        },
      ],
      enableWhitelistOnly: false,
    });

    const engine = createBlocklistEngine({
      store,
      dnrApi,
      tabsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => clockDate,
    });

    await engine.syncRules();
    expect(
      dnrRules.some(
        (r) =>
          r.id >= DNR_SCHEDULED_BLOCK_ID_START &&
          r.id <= DNR_SCHEDULED_BLOCK_ID_END,
      ),
    ).toBe(true);
    expect(tabsApi.update).toHaveBeenCalledTimes(1);
    expect(tabsApi.update).toHaveBeenCalledWith(1, {
      url: 'chrome-extension://test-id/blocked.html?domain=espn.com&reason=scheduled_block&schedule=Deep+Work',
    });

    // Advance past schedule end -> scheduled DNR rules removed automatically
    clockDate = new Date(2026, 11, 20, 11, 5, 0);
    await engine.syncRules();
    expect(
      dnrRules.some(
        (r) =>
          r.id >= DNR_SCHEDULED_BLOCK_ID_START &&
          r.id <= DNR_SCHEDULED_BLOCK_ID_END,
      ),
    ).toBe(false);
  });

  it('activates strict Whitelist-Only DNR during Pomodoro focus and pauses DNR rules during break when enabled', async () => {
    const nowMs = Date.parse(NOW_ISO);
    const dnrRules: Browser.declarativeNetRequest.Rule[] = [];
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => [...dnrRules]),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
        const removeSet = new Set(removeRuleIds);
        const remaining = dnrRules.filter((r) => !removeSet.has(r.id));
        dnrRules.length = 0;
        dnrRules.push(...remaining, ...addRules);
      }),
    };

    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      pomodoro: {
        workMinutes: 25,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        cyclesBeforeLongBreak: 4,
        autoStartBreaks: true,
        autoStartWork: false,
        focusProfileId: null,
        strictBlockDuringFocus: true,
        pauseBlockingOnBreak: true,
      },
    });
    await store.saveBlocklist([
      {
        id: 'b-espn',
        domain: 'espn.com',
        matchSubdomains: true,
        redirectUrl: null,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ]);

    const engine = createBlocklistEngine({
      store,
      storageArea: fakeBrowser.storage.local,
      dnrApi,
      tabsApi: null,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(nowMs),
    });

    // Running WORK session with strictBlockDuringFocus -> Whitelist-Only catch-all active
    await fakeBrowser.storage.local.set({
      'fl_bg:pomodoro': {
        phase: 'WORK',
        status: 'RUNNING',
        startedAt: nowMs,
        endsAt: nowMs + 25 * 60_000,
        remainingSeconds: 25 * 60,
        completedCycles: 0,
        totalFocusSecondsToday: 0,
        lastResetDate: '2026-12-25',
      },
    });
    await engine.syncRules();
    const catchAll = dnrRules.find((r) => r.id === DNR_WHITELIST_ONLY_CATCHALL_ID);
    expect(catchAll).toBeDefined();
    expect(catchAll?.action.redirect?.extensionPath).toContain('Pomodoro+Focus');

    // Running SHORT_BREAK with pauseBlockingOnBreak -> all managed DNR rules paused
    await fakeBrowser.storage.local.set({
      'fl_bg:pomodoro': {
        phase: 'SHORT_BREAK',
        status: 'RUNNING',
        startedAt: nowMs,
        endsAt: nowMs + 5 * 60_000,
        remainingSeconds: 5 * 60,
        completedCycles: 1,
        totalFocusSecondsToday: 25 * 60,
        lastResetDate: '2026-12-25',
      },
    });
    await engine.syncRules();
    expect(dnrRules).toHaveLength(0);
  });

  it('builds Adult Content Blocking DNR domain, TLD, keyword, and SafeSearch rules with strict priority mode', async () => {
    const standardRules = buildDnrRules(
      [],
      [],
      false,
      [],
      Date.parse(NOW_ISO),
      undefined,
      undefined,
      {
        enabled: true,
        blockAdultDomains: true,
        blockAdultTlds: true,
        blockExplicitKeywords: true,
        enforceSafeSearch: true,
        allowExceptions: true,
        redirectUrl: null,
      },
    );

    const domRule = standardRules.find((r) => r.id === DNR_ADULT_DOMAINS_RULE_ID)!;
    const tldRule = standardRules.find((r) => r.id === DNR_ADULT_TLD_RULE_ID)!;
    const kwRule = standardRules.find((r) => r.id === DNR_ADULT_KEYWORD_RULE_ID)!;
    expect(domRule.priority).toBe(DNR_PRIORITY_ADULT_BLOCK);
    expect(domRule.condition.requestDomains?.length).toBeGreaterThanOrEqual(100);
    expect(tldRule.condition.regexFilter).toContain('xxx');
    expect(tldRule.condition.excludedRequestDomains).toEqual(['localhost', '127.0.0.1']);
    expect(kwRule.condition.regexFilter).toContain('hentai');
    expect(kwRule.condition.excludedRequestDomains).toEqual(['localhost', '127.0.0.1']);
    expect(domRule.action.redirect?.extensionPath).toContain('reason=adult_content');

    const safeSearchRules = standardRules.filter(
      (r) =>
        r.id >= DNR_SAFESEARCH_ID_START &&
        r.id < DNR_SAFESEARCH_ID_START + 5,
    );
    expect(safeSearchRules).toHaveLength(5);
    expect(safeSearchRules.every((r) => r.priority === DNR_PRIORITY_SAFESEARCH)).toBe(true);
    expect(DNR_PRIORITY_SAFESEARCH).toBeLessThan(DNR_PRIORITY_ADULT_BLOCK);
    expect(safeSearchRules[2]?.condition.urlFilter).toBe('||duckduckgo.com/?');
    expect(
      safeSearchRules[0]?.action.redirect?.transform?.queryTransform
        ?.addOrReplaceParams,
    ).toEqual([{ key: 'safe', value: 'active' }]);

    // Strict mode (allowExceptions: false) raises priority above exceptions (100)
    const strictRules = buildDnrRules(
      [],
      [],
      false,
      [],
      Date.parse(NOW_ISO),
      undefined,
      undefined,
      {
        enabled: true,
        blockAdultDomains: true,
        blockAdultTlds: false,
        blockExplicitKeywords: false,
        enforceSafeSearch: false,
        allowExceptions: false,
        redirectUrl: 'https://en.wikipedia.org/',
      },
    );
    const strictDom = strictRules.find((r) => r.id === DNR_ADULT_DOMAINS_RULE_ID)!;
    expect(strictDom.priority).toBe(DNR_PRIORITY_ADULT_STRICT);
    expect(strictDom.priority).toBeGreaterThan(DNR_PRIORITY_DOMAIN_EXCEPTION);
    expect(strictDom.action.redirect?.url).toBe('https://en.wikipedia.org/');

    // Syncing then disabling removes all 31_000..34_999 rules
    const dnrRules: Browser.declarativeNetRequest.Rule[] = [];
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => [...dnrRules]),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
        const removeSet = new Set(removeRuleIds);
        const remaining = dnrRules.filter((r) => !removeSet.has(r.id));
        dnrRules.length = 0;
        dnrRules.push(...remaining, ...addRules);
      }),
    };
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      adultContent: {
        enabled: true,
        blockAdultDomains: true,
        blockAdultTlds: true,
        blockExplicitKeywords: true,
        enforceSafeSearch: true,
        allowExceptions: true,
        redirectUrl: null,
      },
    });
    const engine = createBlocklistEngine({
      store,
      storageArea: fakeBrowser.storage.local,
      dnrApi,
      tabsApi: null,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(NOW_ISO),
    });
    await engine.syncRules();
    expect(
      dnrRules.some(
        (r) =>
          r.id >= DNR_ADULT_BLOCK_ID_START && r.id <= DNR_ADULT_BLOCK_ID_END,
      ),
    ).toBe(true);

    await store.saveSettings({
      ...(await store.getSettings()),
      adultContent: {
        enabled: false,
        blockAdultDomains: true,
        blockAdultTlds: true,
        blockExplicitKeywords: true,
        enforceSafeSearch: true,
        allowExceptions: true,
        redirectUrl: null,
      },
    });
    await engine.syncRules();
    expect(
      dnrRules.some(
        (r) =>
          r.id >= DNR_ADULT_BLOCK_ID_START && r.id <= DNR_ADULT_BLOCK_ID_END,
      ),
    ).toBe(false);
  });

  it('builds third-party tracker blocking and tracking-param stripping DNR rules in band 35_000', () => {
    const rules = buildDnrRules(
      [],
      [],
      false,
      [],
      Date.parse(NOW_ISO),
      undefined,
      undefined,
      undefined,
      {
        enabled: true,
        blockDetectedTrackers: true,
        stripTrackingParams: true,
      },
    );

    const blockRule = rules.find((r) => r.id === DNR_TRACKER_DOMAINS_RULE_ID)!;
    const paramRule = rules.find((r) => r.id === DNR_TRACKER_PARAMS_RULE_ID)!;
    expect(blockRule.priority).toBe(DNR_PRIORITY_TRACKER_BLOCK);
    expect(blockRule.action.type).toBe('block');
    expect(blockRule.condition.domainType).toBe('thirdParty');
    expect(blockRule.condition.requestDomains?.length).toBeGreaterThanOrEqual(60);

    expect(paramRule.priority).toBe(DNR_PRIORITY_TRACKER_PARAMS);
    expect(DNR_PRIORITY_TRACKER_PARAMS).toBeLessThan(DNR_PRIORITY_CUSTOM_BLOCK);
    expect(paramRule.condition.urlFilter).toBe('*?*');
    expect(
      paramRule.action.redirect?.transform?.queryTransform?.removeParams,
    ).toContain('utm_source');
    expect(
      paramRule.action.redirect?.transform?.queryTransform?.removeParams,
    ).toContain('fbclid');

    // Disabled or paused emits none
    expect(
      buildDnrRules([], [], true, [], Date.parse(NOW_ISO), undefined, undefined, undefined, {
        enabled: true,
        blockDetectedTrackers: true,
        stripTrackingParams: true,
      }),
    ).toEqual([]);
  });

  it('builds Threat Protection DNR rules in band 36_000..36_999 and invokes onThreatBlocked', async () => {
    const threatCfg = {
      enabled: true,
      blockPhishing: true,
      blockMalware: true,
      blockCryptominers: true,
      blockScams: true,
      enableHeuristics: true,
      allowExceptions: true,
      showAlerts: true,
    };
    const rules = buildDnrRules(
      [],
      [],
      false,
      [],
      Date.parse(NOW_ISO),
      undefined,
      undefined,
      undefined,
      undefined,
      threatCfg,
    );

    const phish = rules.find((r) => r.id === DNR_THREAT_PHISHING_RULE_ID)!;
    const malware = rules.find((r) => r.id === DNR_THREAT_MALWARE_RULE_ID)!;
    const minerMain = rules.find(
      (r) => r.id === DNR_THREAT_CRYPTOMINER_MAIN_RULE_ID,
    )!;
    const minerSub = rules.find(
      (r) => r.id === DNR_THREAT_CRYPTOMINER_SUB_RULE_ID,
    )!;
    const scam = rules.find((r) => r.id === DNR_THREAT_SCAM_RULE_ID)!;

    expect(phish.priority).toBe(DNR_PRIORITY_THREAT_BLOCK);
    expect(phish.action.redirect?.extensionPath).toContain('reason=threat');
    expect(malware.action.redirect?.extensionPath).toContain(
      'threatCategory=malware',
    );
    expect(minerMain.condition.requestDomains).toContain('coinhive.com');
    expect(minerSub.action.type).toBe('block');
    expect(scam.action.redirect?.extensionPath).toContain('threatCategory=scam');

    const smartScreenUrlRule = rules.find(
      (r) =>
        r.id >= DNR_THREAT_URL_RULE_ID_START &&
        r.condition.urlFilter ===
          '||demo.smartscreen.msft.net/phishingdemo.html',
    );
    expect(smartScreenUrlRule).toBeDefined();
    expect(smartScreenUrlRule?.action.redirect?.extensionPath).toContain(
      'threatRule=catalog_url',
    );
    expect(smartScreenUrlRule?.action.redirect?.extensionPath).toContain(
      'domain=demo.smartscreen.msft.net',
    );

    const strictRules = buildDnrRules(
      [],
      [],
      false,
      [],
      Date.parse(NOW_ISO),
      undefined,
      undefined,
      undefined,
      undefined,
      { ...threatCfg, allowExceptions: false },
    );
    expect(
      strictRules.find((r) => r.id === DNR_THREAT_PHISHING_RULE_ID)?.priority,
    ).toBe(DNR_PRIORITY_THREAT_STRICT);
    expect(DNR_PRIORITY_THREAT_STRICT).toBeGreaterThan(
      DNR_PRIORITY_DOMAIN_EXCEPTION,
    );

    // onThreatBlocked callback fires when redirecting a threat tab
    const onThreatBlocked = vi.fn();
    const dnrRules: Browser.declarativeNetRequest.Rule[] = [];
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => [...dnrRules]),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
        const removeSet = new Set(removeRuleIds);
        const remaining = dnrRules.filter((r) => !removeSet.has(r.id));
        dnrRules.length = 0;
        dnrRules.push(...remaining, ...addRules);
      }),
    };
    const tabsApi: TabsApiLike = {
      query: vi.fn(async () => [
        { id: 7, url: 'https://phishing.focuslayer.test/login' } as Browser.tabs.Tab,
      ]),
      update: vi.fn(async () => undefined),
    };
    const engine = createBlocklistEngine({
      store,
      dnrApi,
      tabsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(NOW_ISO),
      onThreatBlocked,
    });
    await engine.syncRules();
    expect(
      dnrRules.some(
        (r) =>
          r.id >= DNR_THREAT_BLOCK_ID_START && r.id <= DNR_THREAT_BLOCK_ID_END,
      ),
    ).toBe(true);
    expect(onThreatBlocked).toHaveBeenCalledTimes(1);
    expect(onThreatBlocked).toHaveBeenCalledWith(
      expect.objectContaining({
        tabId: 7,
        domain: 'phishing.focuslayer.test',
        category: 'phishing',
      }),
    );
  });

  it('rewrites search URLs with SafeSearch fallback, filters unsupported regex rules, and closes Incognito windows/tabs', async () => {
    const dnrRules: Browser.declarativeNetRequest.Rule[] = [];
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => [...dnrRules]),
      updateDynamicRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
        const removeSet = new Set(removeRuleIds);
        const remaining = dnrRules.filter((r) => !removeSet.has(r.id));
        dnrRules.length = 0;
        dnrRules.push(...remaining, ...addRules);
      }),
      isRegexSupported: vi.fn(async ({ regex }) => ({
        isSupported: !regex.includes('shemale'),
        reason: regex.includes('shemale') ? 'memoryLimitExceeded' : undefined,
      })),
    };
    const tabsApi: TabsApiLike = {
      query: vi.fn(async () => [
        { id: 1, url: 'https://www.google.co.in/search?q=cats' } as Browser.tabs.Tab,
        { id: 2, incognito: true, windowId: 55, url: 'https://example.com/' } as Browser.tabs.Tab,
      ]),
      update: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
    };
    const windowsApi: WindowsApiLike = {
      getAll: vi.fn(async () => [
        { id: 55, incognito: true } as Browser.windows.Window,
        { id: 1, incognito: false } as Browser.windows.Window,
      ]),
      remove: vi.fn(async () => undefined),
    };

    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      adultContent: {
        enabled: true,
        blockAdultDomains: true,
        blockAdultTlds: true,
        blockExplicitKeywords: true,
        enforceSafeSearch: true,
        allowExceptions: true,
        blockIncognito: true,
        redirectUrl: null,
      },
    });

    const engine = createBlocklistEngine({
      store,
      dnrApi,
      tabsApi,
      windowsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(NOW_ISO),
    });

    await engine.syncRules();

    // Unsupported regex chunk filtered out cleanly while SafeSearch rules still synced
    expect(
      dnrRules.some((r) => r.id === DNR_SAFESEARCH_ID_START),
    ).toBe(true);
    expect(
      dnrRules.some((r) => r.condition.regexFilter?.includes('shemale')),
    ).toBe(false);

    // Incognito window closed immediately and Google India search rewritten with safe=active
    expect(windowsApi.remove).toHaveBeenCalledWith(55);
    expect(windowsApi.remove).not.toHaveBeenCalledWith(1);
    expect(tabsApi.update).toHaveBeenCalledWith(1, {
      url: 'https://www.google.co.in/search?q=cats&safe=active',
    });

    // Already-safe URL returns false (no redirect loop)
    const didRewrite = await engine.handleTabUpdated(1, {
      url: 'https://www.google.co.in/search?q=cats&safe=active',
    });
    expect(didRewrite).toBe(false);
  });

  it('catches unlisted adult sites via title updates, caches detected hosts, and skips storage reads on benign titles', async () => {
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      adultContent: {
        enabled: true,
        blockAdultDomains: true,
        blockAdultTlds: true,
        blockExplicitKeywords: true,
        enforceSafeSearch: true,
        allowExceptions: true,
        blockIncognito: false,
        scanPageContent: true,
        redirectUrl: null,
      },
    });
    const tabsApi: TabsApiLike = {
      query: vi.fn(async () => []),
      update: vi.fn(async () => undefined),
    };
    const engine = createBlocklistEngine({
      store,
      dnrApi: null,
      tabsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(NOW_ISO),
    });

    const getSettingsSpy = vi.spyOn(store, 'getSettings');
    const callsBefore = getSettingsSpy.mock.calls.length;

    // Benign title triggers ZERO storage reads
    const benignResult = await engine.handleTabUpdated(
      11,
      { title: 'MDN Web Docs - JavaScript' },
      { id: 11, url: 'https://developer.mozilla.org/en-US/' } as Browser.tabs.Tab,
    );
    expect(benignResult).toBe(false);
    expect(getSettingsSpy.mock.calls.length).toBe(callsBefore);

    // Unlisted domain with explicit title is immediately blocked & cached
    const blocked = await engine.handleTabUpdated(
      12,
      { title: 'X Anime Porn - Watch Hentai Free' },
      { id: 12, url: 'https://randomsite99.example/' } as Browser.tabs.Tab,
    );
    expect(blocked).toBe(true);
    expect(tabsApi.update).toHaveBeenCalledWith(12, {
      url: expect.stringContaining('reason=adult_content'),
    });

    // Cached host blocks subsequent navigation even without title
    (tabsApi.update as ReturnType<typeof vi.fn>).mockClear();
    const cachedBlocked = await engine.handleTabUpdated(12, {
      url: 'https://randomsite99.example/gallery',
    });
    expect(cachedBlocked).toBe(true);
    expect(tabsApi.update).toHaveBeenCalledTimes(1);

    // Respects domain exceptions when allowExceptions is true
    await store.saveDomainExceptions([
      {
        id: 'exc-99',
        domain: 'randomsite99.example',
        matchSubdomains: true,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ]);
    const exemptedRes = await engine.handleContentAdultDetected(
      12,
      'https://randomsite99.example/',
      ['rta_meta_tag'],
    );
    expect(exemptedRes).toEqual({ blocked: false, redirectUrl: null });

    // Overrides exception when allowExceptions is false
    await store.saveSettings({
      ...(await store.getSettings()),
      adultContent: {
        ...(await store.getSettings()).adultContent!,
        allowExceptions: false,
      },
    });
    const strictRes = await engine.handleContentAdultDetected(
      12,
      'https://randomsite99.example/',
      ['rta_meta_tag'],
    );
    expect(strictRes.blocked).toBe(true);

    // Safe hosts are never blocked or cached by handleContentAdultDetected
    const safeHostRes = await engine.handleContentAdultDetected(
      13,
      'https://en.wikipedia.org/wiki/Pornography',
      ['rta_meta_tag'],
    );
    expect(safeHostRes).toEqual({ blocked: false, redirectUrl: null });

    // Parent domain exception evicts cached subdomain during syncRules()
    await store.saveSettings({
      ...(await store.getSettings()),
      adultContent: {
        ...(await store.getSettings()).adultContent!,
        allowExceptions: true,
      },
    });
    const subDetect = await engine.handleContentAdultDetected(
      14,
      'https://sub.parentexc.example/',
      ['rta_meta_tag'],
    );
    expect(subDetect.blocked).toBe(true);

    await store.saveDomainExceptions([
      {
        id: 'exc-parent',
        domain: 'parentexc.example',
        matchSubdomains: true,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ]);
    await engine.syncRules();
    (tabsApi.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      { id: 14, url: 'https://sub.parentexc.example/' } as Browser.tabs.Tab,
    ]);
    (tabsApi.update as ReturnType<typeof vi.fn>).mockClear();
    await engine.enforceOpenTabs([], [
      {
        id: 'exc-parent',
        domain: 'parentexc.example',
        matchSubdomains: true,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ], false, [], Date.parse(NOW_ISO), undefined, undefined, (await store.getSettings()).adultContent);
    expect(tabsApi.update).not.toHaveBeenCalled();

    // Active parent temporary unlock prevents enforceOpenTabs and handleContentAdultDetected from blocking cached subdomain
    const tempUnlock = {
      domain: 'randomsite99.example',
      unlockedAt: NOW_ISO,
      expiresAt: Date.parse(NOW_ISO) + 15 * 60_000,
    };
    await engine.grantTempUnlock(tempUnlock);
    const unlockedContentRes = await engine.handleContentAdultDetected(
      15,
      'https://sub.randomsite99.example/',
      ['rta_meta_tag'],
    );
    expect(unlockedContentRes).toEqual({ blocked: false, redirectUrl: null });

    (tabsApi.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      { id: 15, url: 'https://sub.randomsite99.example/' } as Browser.tabs.Tab,
    ]);
    (tabsApi.update as ReturnType<typeof vi.fn>).mockClear();
    await engine.enforceOpenTabs(
      [],
      [],
      false,
      [tempUnlock],
      Date.parse(NOW_ISO),
      undefined,
      undefined,
      (await store.getSettings()).adultContent,
    );
    expect(tabsApi.update).not.toHaveBeenCalled();
  });

  it('enforces standalone incognitoBlocking across close_windows, block_page, enforce_rules, and blockDuringSchedulesOnly', async () => {
    const mockTabs: Browser.tabs.Tab[] = [
      { id: 101, windowId: 10, incognito: true, url: 'https://blocked.example/' } as Browser.tabs.Tab,
      { id: 102, windowId: 10, incognito: true, url: 'https://allowed.example/' } as Browser.tabs.Tab,
      { id: 103, windowId: 10, incognito: true, url: 'chrome-extension://test-id/blocked.html?reason=incognito_blocked' } as Browser.tabs.Tab,
    ];
    const tabsApi = {
      query: vi.fn(async () => mockTabs),
      update: vi.fn(async () => ({} as Browser.tabs.Tab)),
      remove: vi.fn(async () => {}),
    };
    const windowsApi = {
      getAll: vi.fn(async () => [{ id: 10, incognito: true } as Browser.windows.Window]),
      remove: vi.fn(async () => {}),
    };
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => []),
      updateDynamicRules: vi.fn(async () => {}),
    };
    const engine = createBlocklistEngine({
      store,
      storageArea: fakeBrowser.storage.local,
      dnrApi,
      tabsApi,
      windowsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(NOW_ISO),
    });

    await store.saveBlocklist([
      {
        id: 'b-inc-1',
        domain: 'blocked.example',
        matchSubdomains: true,
        redirectUrl: null,
        enabled: true,
        createdAt: NOW_ISO,
      },
    ]);

    // 1. enforce_rules: blocks only blocked.example inside incognito, leaves allowed.example and window intact
    await store.saveSettings({
      ...(await store.getSettings()),
      incognitoBlocking: {
        enabled: true,
        mode: 'enforce_rules',
        blockDuringSchedulesOnly: false,
        warnWhenPermissionMissing: true,
      },
    });
    await engine.syncRules();
    expect(windowsApi.remove).not.toHaveBeenCalled();
    expect(tabsApi.update).toHaveBeenCalledTimes(1);
    expect(tabsApi.update).toHaveBeenCalledWith(101, {
      url: expect.stringContaining('reason=blocklist'),
    });

    // 2. block_page: redirects non-extension incognito tabs, does NOT redirect-loop blocked.html
    tabsApi.update.mockClear();
    await store.saveSettings({
      ...(await store.getSettings()),
      incognitoBlocking: {
        enabled: true,
        mode: 'block_page',
        blockDuringSchedulesOnly: false,
        warnWhenPermissionMissing: true,
      },
    });
    await engine.syncRules();
    expect(windowsApi.remove).not.toHaveBeenCalled();
    expect(tabsApi.update).toHaveBeenCalledTimes(2);
    const redirectedIds = (tabsApi.update.mock.calls as unknown[][]).map((c) => c[0]);
    expect(redirectedIds).toContain(101);
    expect(redirectedIds).toContain(102);
    expect(redirectedIds).not.toContain(103);

    // 2b. handleIncognitoTabCreated does NOT redirect an extension tab whose URL is only in pendingUrl
    tabsApi.update.mockClear();
    const pendingExtTab = {
      id: 104,
      windowId: 10,
      incognito: true,
      url: '',
      pendingUrl: 'chrome-extension://test-id/options.html#incognito',
    } as Browser.tabs.Tab;
    const blockedPendingExt = await engine.handleIncognitoTabCreated(pendingExtTab);
    expect(blockedPendingExt).toBe(false);
    expect(tabsApi.update).not.toHaveBeenCalled();

    // 3. blockDuringSchedulesOnly: inactive when no schedule matches
    tabsApi.update.mockClear();
    await store.saveSettings({
      ...(await store.getSettings()),
      incognitoBlocking: {
        enabled: true,
        mode: 'close_windows',
        blockDuringSchedulesOnly: true,
        warnWhenPermissionMissing: true,
      },
    });
    await engine.syncRules();
    expect(windowsApi.remove).not.toHaveBeenCalled();

    // Activate a schedule matching NOW_ISO (Sunday/Monday check via Date.getDay)
    const nowDate = new Date(NOW_ISO);
    await store.upsertSchedule({
      id: 'sched-inc-1',
      name: 'Focus Incognito',
      profileId: 'default',
      daysOfWeek: [nowDate.getDay()],
      startTime: '00:00',
      endTime: '23:59',
      enabled: true,
    });
    await engine.syncRules();
    expect(windowsApi.remove).toHaveBeenCalledWith(10);
  });

  it('guards chrome://extensions, about:addons, and flags during locked state and honors unlock & settings bypass', async () => {
    const tabsApi = {
      query: vi.fn(async () => []),
      update: vi.fn(async () => ({} as Browser.tabs.Tab)),
      remove: vi.fn(async () => {}),
    };
    const dnrApi: DnrApiLike = {
      getDynamicRules: vi.fn(async () => []),
      updateDynamicRules: vi.fn(async () => {}),
    };
    const engine = createBlocklistEngine({
      store,
      storageArea: fakeBrowser.storage.local,
      dnrApi,
      tabsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(NOW_ISO),
    });

    await store.saveSettings({
      ...(await store.getSettings()),
      frictionLock: {
        pinHash: '0'.repeat(64),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
      tamperProtection: {
        enabled: true,
        blockExtensionsPage: true,
        blockDeveloperToolsPages: true,
        onlyWhileLockedOrScheduled: true,
        logTamperAttempts: true,
      },
    });

    const blockedExt = await engine.handleTabUpdated(
      50,
      { url: 'chrome://extensions/?id=test' },
      { id: 50, url: 'chrome://extensions/?id=test' } as Browser.tabs.Tab,
    );
    expect(blockedExt).toBe(true);
    expect(tabsApi.update).toHaveBeenCalledWith(50, {
      url: expect.stringContaining('reason=tamper_guard'),
    });

    const blockedFlags = await engine.handleTabUpdated(
      51,
      { url: 'about:config' },
      { id: 51, url: 'about:config' } as Browser.tabs.Tab,
    );
    expect(blockedFlags).toBe(true);

    const log = await store.getTamperLog();
    expect(log.events).toHaveLength(2);
    expect(log.events.map((e) => e.sanitizedUrl)).toEqual([
      'about:config',
      'chrome://extensions',
    ]);

    // Temporary settings bypass allows chrome://extensions
    tabsApi.update.mockClear();
    engine.grantExtensionSettingsBypass(60_000);
    const bypassed = await engine.handleTabUpdated(
      52,
      { url: 'chrome://extensions/' },
      { id: 52, url: 'chrome://extensions/' } as Browser.tabs.Tab,
    );
    expect(bypassed).toBe(false);
    expect(tabsApi.update).not.toHaveBeenCalled();

    // Unlocked Friction Lock allows chrome://extensions when onlyWhileLockedOrScheduled is true
    const unlockedEngine = createBlocklistEngine({
      store,
      storageArea: fakeBrowser.storage.local,
      dnrApi,
      tabsApi,
      getExtensionUrl: (p) => `chrome-extension://test-id${p}`,
      now: () => new Date(NOW_ISO),
    });
    await store.saveSettings({
      ...(await store.getSettings()),
      frictionLock: {
        pinHash: '0'.repeat(64),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: Date.parse(NOW_ISO) + 60_000,
      },
    });
    const allowedUnlocked = await unlockedEngine.handleTabUpdated(
      53,
      { url: 'chrome://extensions/' },
      { id: 53, url: 'chrome://extensions/' } as Browser.tabs.Tab,
    );
    expect(allowedUnlocked).toBe(false);
    expect(tabsApi.update).not.toHaveBeenCalled();
  });
});
