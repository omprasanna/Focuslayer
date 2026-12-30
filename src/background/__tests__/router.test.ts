import type { Browser } from 'wxt/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { sendRequest } from '../../messaging/bus.ts';
import { BUILT_IN_PROFILE_IDS } from '../../storage/defaults.ts';
import { createStorageStore } from '../../storage/store.ts';
import { createAnalyticsEngine } from '../analytics.ts';
import {
  PHRASE_LENGTH,
  PIN_LOCKOUT_MS,
  PIN_MAX_FAILURES,
  PIN_RECOVERY_SECONDS,
  PRIVILEGED_REQUEST_TYPES,
  isAllowedSender,
  registerBackgroundMessageRouter,
  sha256Hex,
} from '../router.ts';
import { createFocusScheduler } from '../scheduler.ts';
import { createTimeTracker } from '../timeTracker.ts';

describe('background message router', () => {
  let store: ReturnType<typeof createStorageStore>;
  let unsub: (() => void) | null = null;
  let fixedNow = new Date(2026, 11, 20, 10, 0, 0);

  function mountRouter(broadcastState = vi.fn(async () => {})) {
    const analytics = createAnalyticsEngine({ store });
    const timeTracker = createTimeTracker({
      store,
      storageArea: fakeBrowser.storage.local,
    });
    const scheduler = createFocusScheduler({
      store,
      storageArea: fakeBrowser.storage.local,
    });

    unsub = registerBackgroundMessageRouter({
      store,
      analytics,
      scheduler,
      timeTracker,
      storageArea: fakeBrowser.storage.local,
      now: () => fixedNow,
      broadcastState,
    });

    return { analytics, timeTracker, scheduler, broadcastState };
  }

  beforeEach(async () => {
    fakeBrowser.reset();
    fixedNow = new Date(2026, 11, 20, 10, 0, 0);
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(fixedNow);
  });

  afterEach(() => {
    unsub?.();
    unsub = null;
  });

  it('enforces Friction Lock on loosening actions and unlocks with valid SHA-256 PIN', async () => {
    const { broadcastState } = mountRouter();

    // Enable a rule and set PIN lock ("1234")
    const enableRes = await sendRequest('UPDATE_RULE', {
      profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      platform: 'youtube',
      ruleKey: 'hide_shorts_home',
      enabled: true,
    });
    expect(enableRes.ok).toBe(true);
    expect(broadcastState).toHaveBeenCalledTimes(1);

    const pinHash = await sha256Hex('1234');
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

    // Loosening a rule while locked must fail with LOCKED_BY_FRICTION
    const disableLocked = await sendRequest('UPDATE_RULE', {
      profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      platform: 'youtube',
      ruleKey: 'hide_shorts_home',
      enabled: false,
    });
    expect(disableLocked.ok).toBe(false);
    if (!disableLocked.ok) {
      expect(disableLocked.error).toBe('LOCKED_BY_FRICTION');
    }

    // Wrong PIN fails with INVALID_PIN
    const badPin = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PIN',
      value: '9999',
    });
    expect(badPin.ok).toBe(false);
    if (!badPin.ok) {
      expect(badPin.error).toBe('INVALID_PIN');
    }

    // Correct PIN grants 10-minute unlock window
    const goodPin = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PIN',
      value: '1234',
    });
    expect(goodPin.ok).toBe(true);

    // Now disabling rule succeeds
    const disableUnlocked = await sendRequest('UPDATE_RULE', {
      profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      platform: 'youtube',
      ruleKey: 'hide_shorts_home',
      enabled: false,
    });
    expect(disableUnlocked.ok).toBe(true);
  });

  it('enforces server-owned COOLDOWN challenge and rejects COOLDOWN when cooldownSeconds is 0', async () => {
    mountRouter();
    const pinHash = await sha256Hex('1234');
    const settings = await store.getSettings();

    // PIN-only mode (cooldownSeconds: 0) must reject COOLDOWN on both endpoints
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    const startDisabled = await sendRequest('START_FRICTION_CHALLENGE', {
      method: 'COOLDOWN',
    });
    expect(startDisabled.ok).toBe(false);
    if (!startDisabled.ok) expect(startDisabled.error).toBe('INVALID_PAYLOAD');

    const verifyDisabled = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'COOLDOWN',
    });
    expect(verifyDisabled.ok).toBe(false);
    if (!verifyDisabled.ok) expect(verifyDisabled.error).toBe('INVALID_PAYLOAD');

    // Enable 60s cooldown
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: null,
        cooldownSeconds: 60,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    // COOLDOWN without starting a challenge -> CHALLENGE_INVALID
    const noChallenge = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'COOLDOWN',
    });
    expect(noChallenge.ok).toBe(false);
    if (!noChallenge.ok) expect(noChallenge.error).toBe('CHALLENGE_INVALID');

    // Start challenge -> pending before readyAt
    const started = await sendRequest('START_FRICTION_CHALLENGE', {
      method: 'COOLDOWN',
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    fixedNow = new Date(fixedNow.getTime() + 30_000);
    const pending = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'COOLDOWN',
      challengeId: started.data.challengeId,
    });
    expect(pending.ok).toBe(false);
    if (!pending.ok) expect(pending.error).toBe('CHALLENGE_PENDING');

    // After readyAt -> challenge is still alive and unlocks
    fixedNow = new Date(fixedNow.getTime() + 30_000);
    const unlocked = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'COOLDOWN',
      challengeId: started.data.challengeId,
    });
    expect(unlocked.ok).toBe(true);
  });

  it('enforces generated 40-char PHRASE challenge and clears it on mismatch', async () => {
    mountRouter();
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: null,
        cooldownSeconds: 0,
        phraseLockEnabled: true,
        unlockedUntil: null,
      },
    });

    const first = await sendRequest('START_FRICTION_CHALLENGE', {
      method: 'PHRASE',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.phrase).toHaveLength(PHRASE_LENGTH);

    // Wrong phrase -> CHALLENGE_INVALID and clears challenge
    const wrong = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PHRASE',
      challengeId: first.data.challengeId,
      value: 'a'.repeat(PHRASE_LENGTH),
    });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.error).toBe('CHALLENGE_INVALID');

    // Even retrying with the original exact phrase fails because challenge was cleared
    const replay = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PHRASE',
      challengeId: first.data.challengeId,
      value: first.data.phrase!,
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) expect(replay.error).toBe('CHALLENGE_INVALID');

    // Fresh challenge with exact phrase unlocks
    const second = await sendRequest('START_FRICTION_CHALLENGE', {
      method: 'PHRASE',
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    const ok = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PHRASE',
      challengeId: second.data.challengeId,
      value: second.data.phrase!,
    });
    expect(ok.ok).toBe(true);
  });

  it('rate-limits PIN verification after 5 consecutive failures for 60 seconds', async () => {
    mountRouter();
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

    for (let i = 0; i < PIN_MAX_FAILURES; i += 1) {
      const res = await sendRequest('VERIFY_FRICTION_UNLOCK', {
        method: 'PIN',
        value: '0000',
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error).toBe('INVALID_PIN');
    }

    // 6th attempt even with correct PIN is RATE_LIMITED
    const lockedOut = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PIN',
      value: '2468',
    });
    expect(lockedOut.ok).toBe(false);
    if (!lockedOut.ok) expect(lockedOut.error).toBe('RATE_LIMITED');

    // After 61s cooldown expires, correct PIN succeeds
    fixedNow = new Date(fixedNow.getTime() + PIN_LOCKOUT_MS + 1000);
    const recovered = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PIN',
      value: '2468',
    });
    expect(recovered.ok).toBe(true);
  });

  it('serializes concurrent wrong PIN attempts so parallel calls cannot bypass rate limiting', async () => {
    mountRouter();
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

    const attempts = await Promise.all(
      Array.from({ length: PIN_MAX_FAILURES + 1 }, () =>
        sendRequest('VERIFY_FRICTION_UNLOCK', {
          method: 'PIN',
          value: '0000',
        }),
      ),
    );

    const invalidCount = attempts.filter(
      (res) => !res.ok && res.error === 'INVALID_PIN',
    ).length;
    const rateLimitedCount = attempts.filter(
      (res) => !res.ok && res.error === 'RATE_LIMITED',
    ).length;
    expect(invalidCount).toBe(PIN_MAX_FAILURES);
    expect(rateLimitedCount).toBe(1);
  });

  it('blocks loosening UPSERT_PROFILE and editing existing UPSERT_SCHEDULE while locked, while allowing new entries', async () => {
    mountRouter();

    // Enable a rule on default profile and seed an existing schedule
    await store.updateRule(
      BUILT_IN_PROFILE_IDS.DEFAULT,
      'youtube',
      'hide_shorts_home',
      true,
    );
    const existingSchedule = {
      id: 'sched-existing',
      name: 'Work Hours',
      profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      daysOfWeek: [1, 2, 3],
      startTime: '09:00',
      endTime: '17:00',
      enabled: true,
    };
    await store.upsertSchedule(existingSchedule);

    // Enable friction lock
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

    const defaultProfile = (await store.getProfile(BUILT_IN_PROFILE_IDS.DEFAULT))!;
    const loosenProfile = await sendRequest('UPSERT_PROFILE', {
      profile: {
        ...defaultProfile,
        rules: {
          ...defaultProfile.rules,
          youtube: {
            ...defaultProfile.rules.youtube,
            hide_shorts_home: false,
          },
        },
      },
    });
    expect(loosenProfile.ok).toBe(false);
    if (!loosenProfile.ok) expect(loosenProfile.error).toBe('LOCKED_BY_FRICTION');

    // Brand-new profile is allowed while locked
    const newProfileRes = await sendRequest('UPSERT_PROFILE', {
      profile: {
        ...defaultProfile,
        id: 'new-focus-profile',
        name: 'New Focus',
        isBuiltIn: false,
      },
    });
    expect(newProfileRes.ok).toBe(true);

    // Editing an existing schedule while locked is blocked
    const editScheduleRes = await sendRequest('UPSERT_SCHEDULE', {
      schedule: { ...existingSchedule, enabled: false },
    });
    expect(editScheduleRes.ok).toBe(false);
    if (!editScheduleRes.ok) {
      expect(editScheduleRes.error).toBe('LOCKED_BY_FRICTION');
    }

    // Adding a brand-new schedule while locked is allowed
    const newScheduleRes = await sendRequest('UPSERT_SCHEDULE', {
      schedule: {
        id: 'sched-new',
        name: 'Evening Lock',
        profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
        daysOfWeek: [0],
        startTime: '20:00',
        endTime: '22:00',
        enabled: true,
      },
    });
    expect(newScheduleRes.ok).toBe(true);
  });

  it('allows popup and extension page tabs while blocking content script senders on privileged endpoints', () => {
    const popupSender = {} as Browser.runtime.MessageSender;
    const optionsTabSender = {
      tab: { id: 1 } as Browser.tabs.Tab,
      url: fakeBrowser.runtime.getURL('/options.html'),
    } as Browser.runtime.MessageSender;
    const contentSender = {
      tab: { id: 2 } as Browser.tabs.Tab,
      url: 'https://www.youtube.com/watch?v=1',
    } as Browser.runtime.MessageSender;
    const missingUrlTabSender = {
      tab: { id: 3 } as Browser.tabs.Tab,
    } as Browser.runtime.MessageSender;

    for (const type of PRIVILEGED_REQUEST_TYPES) {
      expect(isAllowedSender(type, popupSender)).toBe(true);
      expect(isAllowedSender(type, optionsTabSender)).toBe(true);
      expect(isAllowedSender(type, contentSender)).toBe(false);
      expect(isAllowedSender(type, missingUrlTabSender)).toBe(false);
    }

    for (const openType of [
      'GET_EFFECTIVE_STATE',
      'RECORD_ANALYTICS_BATCH',
      'SAVE_ZAPPED_ELEMENT',
      'OPEN_OPTIONS_PAGE',
    ] as const) {
      expect(isAllowedSender(openType, popupSender)).toBe(true);
      expect(isAllowedSender(openType, optionsTabSender)).toBe(true);
      expect(isAllowedSender(openType, contentSender)).toBe(true);
      expect(isAllowedSender(openType, missingUrlTabSender)).toBe(true);
    }
  });

  it('opens the options page with an optional hash via OPEN_OPTIONS_PAGE', async () => {
    mountRouter();
    const createSpy = vi
      .spyOn(fakeBrowser.tabs, 'create')
      .mockImplementationOnce(
        (async () => ({ id: 42 }) as Browser.tabs.Tab) as typeof fakeBrowser.tabs.create,
      );

    const res = await sendRequest('OPEN_OPTIONS_PAGE', { hash: 'limits' });
    expect(res.ok).toBe(true);
    expect(createSpy).toHaveBeenCalledWith({
      url: `${fakeBrowser.runtime.getURL('/options.html')}#limits`,
    });
  });

  it('validates tab URLs on START_ZAPPER_MODE and records analytics batches', async () => {
    const { analytics } = mountRouter();

    const browserPageTab = await fakeBrowser.tabs.create({
      url: 'chrome://settings/',
    });
    const zapBad = await sendRequest('START_ZAPPER_MODE', {
      tabId: browserPageTab.id!,
    });
    expect(zapBad.ok).toBe(false);
    if (!zapBad.ok) {
      expect(zapBad.error).toBe('UNSUPPORTED_TAB');
    }

    const webTab = await fakeBrowser.tabs.create({
      url: 'https://example.com/',
    });
    const sendMsgSpy = vi
      .spyOn(fakeBrowser.tabs, 'sendMessage')
      .mockResolvedValueOnce(undefined);
    const zapWeb = await sendRequest('START_ZAPPER_MODE', {
      tabId: webTab.id!,
    });
    expect(zapWeb.ok).toBe(true);
    expect(sendMsgSpy).toHaveBeenCalledWith(
      webTab.id,
      expect.objectContaining({
        kind: 'FL_EVENT',
        type: 'TOGGLE_ZAPPER_OVERLAY',
        payload: { active: true },
      }),
    );
    sendMsgSpy.mockRestore();

    const batchRes = await sendRequest('RECORD_ANALYTICS_BATCH', {
      events: [{ platform: 'youtube', contentType: 'shorts', count: 5 }],
    });
    expect(batchRes.ok).toBe(true);

    const summary = await analytics.getWeeklySummary(fixedNow);
    expect(summary.totalHidden).toBe(5);
    expect(summary.label).toBe('This week: 5 hidden');
  });

  it('gates SET_PAUSED and TOGGLE_WHITELIST additions behind Friction Lock while allowing resume/removal', async () => {
    mountRouter();

    const pinHash = await sha256Hex('4321');
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      isPaused: false,
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    // Pausing is blocked when locked
    const pauseLocked = await sendRequest('SET_PAUSED', { paused: true });
    expect(pauseLocked.ok).toBe(false);
    if (!pauseLocked.ok) expect(pauseLocked.error).toBe('LOCKED_BY_FRICTION');

    // Adding a whitelist entry (loosening) is blocked when locked
    const addWlLocked = await sendRequest('TOGGLE_WHITELIST', {
      platform: 'youtube',
      identifier: '@veritasium',
      label: '@veritasium',
    });
    expect(addWlLocked.ok).toBe(false);
    if (!addWlLocked.ok) expect(addWlLocked.error).toBe('LOCKED_BY_FRICTION');

    // Unlock via PIN
    const unlockRes = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PIN',
      value: '4321',
    });
    expect(unlockRes.ok).toBe(true);

    // Now pausing and whitelisting succeed
    const pauseOk = await sendRequest('SET_PAUSED', { paused: true });
    expect(pauseOk.ok).toBe(true);
    if (pauseOk.ok) expect(pauseOk.data.isPaused).toBe(true);

    const addWlOk = await sendRequest('TOGGLE_WHITELIST', {
      platform: 'youtube',
      identifier: '@veritasium',
      label: '@veritasium',
    });
    expect(addWlOk.ok).toBe(true);
    if (addWlOk.ok) expect(addWlOk.data.whitelisted).toBe(true);

    // Re-lock settings: resuming (paused: false) and removing whitelist (tightening) are STILL permitted
    const afterUnlock = await store.getSettings();
    await store.saveSettings({
      ...afterUnlock,
      frictionLock: {
        ...afterUnlock.frictionLock,
        unlockedUntil: null,
      },
    });

    const resumeOk = await sendRequest('SET_PAUSED', { paused: false });
    expect(resumeOk.ok).toBe(true);
    if (resumeOk.ok) expect(resumeOk.data.isPaused).toBe(false);

    const removeWlOk = await sendRequest('TOGGLE_WHITELIST', {
      platform: 'youtube',
      identifier: '@veritasium',
      label: '@veritasium',
    });
    expect(removeWlOk.ok).toBe(true);
    if (removeWlOk.ok) expect(removeWlOk.data.whitelisted).toBe(false);

    // Canonical alias matching: stored "typescript" is recognized & removed as "r/typescript" while locked
    await store.saveWhitelist([
      {
        id: 'wl-ts',
        platform: 'reddit',
        identifier: 'typescript',
        label: 'typescript',
        exemptRules: ['*'],
        createdAt: fixedNow.toISOString(),
      },
    ]);
    const removeAliasOk = await sendRequest('TOGGLE_WHITELIST', {
      platform: 'reddit',
      identifier: 'r/typescript',
      label: 'r/typescript',
    });
    expect(removeAliasOk.ok).toBe(true);
    if (removeAliasOk.ok) {
      expect(removeAliasOk.data.whitelisted).toBe(false);
      expect(removeAliasOk.data.entries).toHaveLength(0);
    }
  });

  it('enforces Friction Lock on DELETE_PROFILE, SAVE_KEYWORDS, SAVE_WHITELIST, SAVE_ZAPPED_ELEMENTS, UPDATE_INTENTIONALITY, RESET_ALL_SETTINGS, and handles TEST_ZAPPED_SELECTOR', async () => {
    mountRouter();

    // Seed data while unlocked
    await store.saveKeywords([
      {
        id: 'kw-1',
        pattern: 'spoiler',
        isRegex: false,
        platforms: ['ALL'],
        enabled: true,
        createdAt: fixedNow.toISOString(),
      },
    ]);
    const zapped = await store.addZappedElement({
      platform: 'youtube',
      hostname: 'www.youtube.com',
      cssSelector: '#ad',
      label: 'Ad',
    });
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      intentionality: {
        ...settings.intentionality,
        enabled: true,
        delaySeconds: 5,
      },
      frictionLock: {
        pinHash: await sha256Hex('7777'),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    // All loosening mutations blocked while locked
    expect((await sendRequest('DELETE_PROFILE', { profileId: 'custom-x' })).ok).toBe(false);
    expect((await sendRequest('SAVE_KEYWORDS', { keywords: [] })).ok).toBe(false);
    // Changing enabled keyword pattern or narrowing scope while locked -> LOCKED_BY_FRICTION
    expect(
      (
        await sendRequest('SAVE_KEYWORDS', {
          keywords: [
            {
              id: 'kw-1',
              pattern: 'zzz-never-matches',
              isRegex: false,
              platforms: ['ALL'],
              enabled: true,
              createdAt: fixedNow.toISOString(),
            },
          ],
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await sendRequest('SAVE_KEYWORDS', {
          keywords: [
            {
              id: 'kw-1',
              pattern: 'spoiler',
              isRegex: false,
              platforms: ['tiktok'],
              enabled: true,
              createdAt: fixedNow.toISOString(),
            },
          ],
        })
      ).ok,
    ).toBe(false);
    // Retargeting an existing whitelist entry ID to another identifier while locked -> LOCKED_BY_FRICTION
    await store.saveWhitelist([
      {
        id: 'w-existing',
        platform: 'youtube',
        identifier: '@safe',
        label: '@safe',
        exemptRules: ['hide_comments'],
        createdAt: fixedNow.toISOString(),
      },
    ]);
    expect(
      (
        await sendRequest('SAVE_WHITELIST', {
          entries: [
            {
              id: 'w-existing',
              platform: 'youtube',
              identifier: '@other-channel',
              label: '@other-channel',
              exemptRules: ['hide_comments'],
              createdAt: fixedNow.toISOString(),
            },
          ],
        })
      ).ok,
    ).toBe(false);
    // Mutating an enabled zapped element's cssSelector while locked -> LOCKED_BY_FRICTION
    expect(
      (
        await sendRequest('SAVE_ZAPPED_ELEMENTS', {
          entries: [{ ...zapped, cssSelector: '#never-matches' }],
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await sendRequest('SAVE_WHITELIST', {
          entries: [
            {
              id: 'w1',
              platform: 'youtube',
              identifier: '@edu',
              label: '@edu',
              exemptRules: ['*'],
              createdAt: fixedNow.toISOString(),
            },
          ],
        })
      ).ok,
    ).toBe(false);
    expect((await sendRequest('SAVE_ZAPPED_ELEMENTS', { entries: [] })).ok).toBe(false);
    expect(
      (
        await sendRequest('UPDATE_INTENTIONALITY', {
          intentionality: { ...settings.intentionality, enabled: false },
        })
      ).ok,
    ).toBe(false);
    expect((await sendRequest('RESET_ALL_SETTINGS')).ok).toBe(false);

    // TEST_ZAPPED_SELECTOR queries matching tabs and aggregates matches
    vi.spyOn(fakeBrowser.tabs, 'query').mockImplementation(
      (async () => [
        { id: 1, url: 'https://www.youtube.com/watch?v=1' } as Browser.tabs.Tab,
      ]) as typeof fakeBrowser.tabs.query,
    );
    vi.spyOn(fakeBrowser.tabs, 'sendMessage').mockImplementation(
      (async () => ({ valid: true, matchedCount: 3 })) as typeof fakeBrowser.tabs.sendMessage,
    );
    const testRes = await sendRequest('TEST_ZAPPED_SELECTOR', {
      platform: 'youtube',
      hostname: zapped.hostname,
      cssSelector: zapped.cssSelector,
    });
    expect(testRes.ok).toBe(true);
    if (testRes.ok) {
      expect(testRes.data).toEqual({
        valid: true,
        openTabsCount: 1,
        matchedCount: 3,
      });
    }

    // TEST_ZAPPED_SELECTOR with platform 'web' queries all http(s) tabs
    const querySpy = vi
      .spyOn(fakeBrowser.tabs, 'query')
      .mockImplementation(
        (async () => [
          { id: 42, url: 'https://blog.example.org/post' } as Browser.tabs.Tab,
        ]) as typeof fakeBrowser.tabs.query,
      );
    const webTestRes = await sendRequest('TEST_ZAPPED_SELECTOR', {
      platform: 'web',
      hostname: 'blog.example.org',
      cssSelector: '.banner',
    });
    expect(querySpy).toHaveBeenCalledWith({
      url: ['http://*/*', 'https://*/*'],
    });
    expect(webTestRes.ok).toBe(true);
    if (webTestRes.ok) {
      expect(webTestRes.data.openTabsCount).toBe(1);
    }

    // Unlock and verify RESET_ALL_SETTINGS clears state back to defaults
    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '7777' })).ok,
    ).toBe(true);
    const resetRes = await sendRequest('RESET_ALL_SETTINGS');
    expect(resetRes.ok).toBe(true);
    expect(await store.getKeywords()).toHaveLength(0);
    expect(await store.getZappedElements()).toHaveLength(0);
  });

  it('handles DELETE_SCHEDULE, schedule overlap rejection, UPDATE_FRICTION_LOCK, LOCK_FRICTION_NOW, PIN recovery, and CLEAR_ANALYTICS', async () => {
    mountRouter();

    // Create initial schedule
    const schedA = {
      id: 's-a',
      name: 'Morning Focus',
      profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      daysOfWeek: [1, 2, 3],
      startTime: '09:00',
      endTime: '12:00',
      enabled: true,
    };
    expect((await sendRequest('UPSERT_SCHEDULE', { schedule: schedA })).ok).toBe(true);

    // Overlapping schedule rejected
    const overlapRes = await sendRequest('UPSERT_SCHEDULE', {
      schedule: {
        id: 's-b',
        name: 'Conflict',
        profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
        daysOfWeek: [2],
        startTime: '11:00',
        endTime: '13:00',
        enabled: true,
      },
    });
    expect(overlapRes.ok).toBe(false);
    if (!overlapRes.ok) {
      expect(overlapRes.error).toBe('INVALID_PAYLOAD');
      expect(overlapRes.message).toContain('Morning Focus');
    }

    // Setting first PIN + cooldown engages lock immediately (friction-free tightening)
    const pinHash = await sha256Hex('5678');
    const lockRes = await sendRequest('UPDATE_FRICTION_LOCK', {
      pinHash,
      cooldownSeconds: 60,
      phraseLockEnabled: false,
    });
    expect(lockRes.ok).toBe(true);

    // Tightening further (enabling phrase lock) while locked is allowed
    const phraseOn = await sendRequest('UPDATE_FRICTION_LOCK', {
      pinHash,
      cooldownSeconds: 60,
      phraseLockEnabled: true,
    });
    expect(phraseOn.ok).toBe(true);

    // Deleting active schedule or lowering cooldown while locked is blocked
    const delLocked = await sendRequest('DELETE_SCHEDULE', { scheduleId: 's-a' });
    expect(delLocked.ok).toBe(false);
    if (!delLocked.ok) expect(delLocked.error).toBe('LOCKED_BY_FRICTION');

    const loosenLock = await sendRequest('UPDATE_FRICTION_LOCK', {
      pinHash,
      cooldownSeconds: 0,
      phraseLockEnabled: true,
    });
    expect(loosenLock.ok).toBe(false);
    if (!loosenLock.ok) expect(loosenLock.error).toBe('LOCKED_BY_FRICTION');

    // PIN Recovery enforces 60s wait, then clears PIN and unlocks
    const recStart = await sendRequest('START_PIN_RECOVERY');
    expect(recStart.ok).toBe(true);
    if (!recStart.ok) return;

    const tooEarly = await sendRequest('COMPLETE_PIN_RECOVERY', {
      challengeId: recStart.data.challengeId,
    });
    expect(tooEarly.ok).toBe(false);
    if (!tooEarly.ok) expect(tooEarly.error).toBe('CHALLENGE_PENDING');

    fixedNow = new Date(fixedNow.getTime() + PIN_RECOVERY_SECONDS * 1000);
    const recDone = await sendRequest('COMPLETE_PIN_RECOVERY', {
      challengeId: recStart.data.challengeId,
    });
    expect(recDone.ok).toBe(true);
    expect((await store.getSettings()).frictionLock.pinHash).toBeNull();

    // Now unlocked: DELETE_SCHEDULE succeeds
    const delUnlocked = await sendRequest('DELETE_SCHEDULE', { scheduleId: 's-a' });
    expect(delUnlocked.ok).toBe(true);
    expect(await store.getSchedules()).toHaveLength(0);

    // LOCK_FRICTION_NOW re-arms lock immediately
    const relock = await sendRequest('LOCK_FRICTION_NOW');
    expect(relock.ok).toBe(true);
    if (relock.ok) {
      expect(relock.data.frictionLock.unlockedUntil).toBeNull();
    }

    // CLEAR_ANALYTICS wipes stored buckets
    await store.recordAnalyticsBatch(
      [{ platform: 'youtube', contentType: 'shorts', count: 5 }],
      fixedNow,
    );
    expect(Object.keys(await store.getAnalytics())).toHaveLength(1);
    const clearRes = await sendRequest('CLEAR_ANALYTICS');
    expect(clearRes.ok).toBe(true);
    expect(Object.keys(await store.getAnalytics())).toHaveLength(0);
  });

  it('blocks UPSERT_SCHEDULE profile-loosening bypass while locked and supports partial UPDATE_FRICTION_LOCK', async () => {
    mountRouter();

    // Activate strict just-the-video preset and arm Friction Lock
    expect(
      (
        await sendRequest('ACTIVATE_PROFILE', {
          profileId: BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO,
        })
      ).ok,
    ).toBe(true);

    const pinHash = await sha256Hex('2468');
    expect(
      (
        await sendRequest('UPDATE_FRICTION_LOCK', {
          pinHash,
          cooldownSeconds: 60,
          phraseLockEnabled: true,
        })
      ).ok,
    ).toBe(true);

    // Creating a new enabled schedule bound to weaker "default" profile must be rejected
    const bypassRes = await sendRequest('UPSERT_SCHEDULE', {
      schedule: {
        id: 'sched-bypass',
        name: 'All Day Bypass',
        profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startTime: '00:00',
        endTime: '00:00',
        enabled: true,
      },
    });
    expect(bypassRes.ok).toBe(false);
    if (!bypassRes.ok) {
      expect(bypassRes.error).toBe('LOCKED_BY_FRICTION');
    }
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO,
    );
    expect(await store.getSchedules()).toHaveLength(0);

    // Unlock, verify partial UPDATE_FRICTION_LOCK preserves unspecified fields
    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' }))
        .ok,
    ).toBe(true);
    const partialRes = await sendRequest('UPDATE_FRICTION_LOCK', {
      cooldownSeconds: 0,
    });
    expect(partialRes.ok).toBe(true);
    if (partialRes.ok) {
      expect(partialRes.data.frictionLock.cooldownSeconds).toBe(0);
      expect(partialRes.data.frictionLock.pinHash).toBe(pinHash);
      expect(partialRes.data.frictionLock.phraseLockEnabled).toBe(true);
    }

    // Switch to weaker default profile, re-lock, and confirm scheduling a stricter profile is still allowed
    expect(
      (
        await sendRequest('ACTIVATE_PROFILE', {
          profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
        })
      ).ok,
    ).toBe(true);
    expect((await sendRequest('LOCK_FRICTION_NOW')).ok).toBe(true);

    const stricterRes = await sendRequest('UPSERT_SCHEDULE', {
      schedule: {
        id: 'sched-stricter',
        name: 'Strict Block',
        profileId: BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO,
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        startTime: '00:00',
        endTime: '00:00',
        enabled: true,
      },
    });
    expect(stricterRes.ok).toBe(true);

    // Clearing or replacing a defaultRedirect via UPSERT_PROFILE while locked must be blocked
    const userProfile = (await store.getProfile(BUILT_IN_PROFILE_IDS.USER_MODE))!;
    expect(userProfile.defaultRedirects.youtube).toBeTruthy();
    const clearRedirectRes = await sendRequest('UPSERT_PROFILE', {
      profile: {
        ...userProfile,
        defaultRedirects: {},
      },
    });
    expect(clearRedirectRes.ok).toBe(false);
    if (!clearRedirectRes.ok) {
      expect(clearRedirectRes.error).toBe('LOCKED_BY_FRICTION');
    }

    const replaceRedirectRes = await sendRequest('UPSERT_PROFILE', {
      profile: {
        ...userProfile,
        defaultRedirects: {
          ...userProfile.defaultRedirects,
          youtube: '/',
        },
      },
    });
    expect(replaceRedirectRes.ok).toBe(false);
    if (!replaceRedirectRes.ok) {
      expect(replaceRedirectRes.error).toBe('LOCKED_BY_FRICTION');
    }
  });

  it('enforces Friction Lock on custom blocklist loosening and exceptions while allowing new blocks friction-free', async () => {
    mountRouter();
    const pinHash = await sha256Hex('7777');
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

    // Adding a blocked site while locked is allowed (tightening)
    const addBlockRes = await sendRequest('TOGGLE_QUICK_BLOCK_DOMAIN', {
      domain: 'www.espn.com',
      blocked: true,
      redirectUrl: 'https://en.wikipedia.org/',
    });
    expect(addBlockRes.ok).toBe(true);
    if (addBlockRes.ok) {
      expect(addBlockRes.data.blocked).toBe(true);
      expect(addBlockRes.data.entries[0]?.domain).toBe('espn.com');
    }

    // Unblocking while locked is rejected
    const unblockRes = await sendRequest('TOGGLE_QUICK_BLOCK_DOMAIN', {
      domain: 'espn.com',
      blocked: false,
    });
    expect(unblockRes.ok).toBe(false);
    if (!unblockRes.ok) {
      expect(unblockRes.error).toBe('LOCKED_BY_FRICTION');
    }

    // Adding a domain exception while locked is rejected
    const addExRes = await sendRequest('TOGGLE_QUICK_DOMAIN_EXCEPTION', {
      domain: 'espn.com',
      exempted: true,
      pathPrefix: '/scores',
    });
    expect(addExRes.ok).toBe(false);
    if (!addExRes.ok) {
      expect(addExRes.error).toBe('LOCKED_BY_FRICTION');
    }

    // Unlock via valid PIN -> unblocking and adding exception succeed
    const unlockRes = await sendRequest('VERIFY_FRICTION_UNLOCK', {
      method: 'PIN',
      value: '7777',
    });
    expect(unlockRes.ok).toBe(true);

    const addExAfterUnlock = await sendRequest('TOGGLE_QUICK_DOMAIN_EXCEPTION', {
      domain: 'espn.com',
      exempted: true,
      pathPrefix: '/scores',
    });
    expect(addExAfterUnlock.ok).toBe(true);

    const unblockAfterUnlock = await sendRequest('TOGGLE_QUICK_BLOCK_DOMAIN', {
      domain: 'espn.com',
      blocked: false,
    });
    expect(unblockAfterUnlock.ok).toBe(true);
  });

  it('normalizes pathPrefix, rejects duplicate IDs, locks redirect edits via quick toggle, and unblocks by pathPrefix', async () => {
    mountRouter();

    // Normalizes pathPrefix ("/Scores/" -> "/scores")
    const saveRes = await sendRequest('SAVE_BLOCKLIST', {
      entries: [
        {
          id: 'blk-path',
          domain: 'WWW.ESPN.COM',
          pathPrefix: '/Scores/',
          matchSubdomains: true,
          redirectUrl: null,
          enabled: true,
          createdAt: fixedNow.toISOString(),
        },
      ],
    });
    expect(saveRes.ok).toBe(true);
    if (saveRes.ok) {
      expect(saveRes.data[0]?.domain).toBe('espn.com');
      expect(saveRes.data[0]?.pathPrefix).toBe('/scores');
    }

    // Rejects duplicate IDs in SAVE_BLOCKLIST
    const dupRes = await sendRequest('SAVE_BLOCKLIST', {
      entries: [
        {
          id: 'dup-id',
          domain: 'a.example.com',
          matchSubdomains: true,
          redirectUrl: null,
          enabled: true,
          createdAt: fixedNow.toISOString(),
        },
        {
          id: 'dup-id',
          domain: 'b.example.com',
          matchSubdomains: true,
          redirectUrl: null,
          enabled: true,
          createdAt: fixedNow.toISOString(),
        },
      ],
    });
    expect(dupRes.ok).toBe(false);
    if (!dupRes.ok) {
      expect(dupRes.error).toBe('INVALID_PAYLOAD');
    }

    // Lock active -> changing redirectUrl of active rule via TOGGLE_QUICK_BLOCK_DOMAIN is blocked
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: await sha256Hex('7777'),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    const redirectEditLocked = await sendRequest('TOGGLE_QUICK_BLOCK_DOMAIN', {
      domain: 'espn.com',
      pathPrefix: '/scores',
      blocked: true,
      redirectUrl: 'https://en.wikipedia.org/',
    });
    expect(redirectEditLocked.ok).toBe(false);
    if (!redirectEditLocked.ok) {
      expect(redirectEditLocked.error).toBe('LOCKED_BY_FRICTION');
    }

    // Unlock and unblock specifically by pathPrefix
    expect(
      (
        await sendRequest('VERIFY_FRICTION_UNLOCK', {
          method: 'PIN',
          value: '7777',
        })
      ).ok,
    ).toBe(true);
    const unblockPathRes = await sendRequest('TOGGLE_QUICK_BLOCK_DOMAIN', {
      domain: 'espn.com',
      pathPrefix: '/Scores/',
      blocked: false,
    });
    expect(unblockPathRes.ok).toBe(true);
    expect(await store.getBlocklist()).toHaveLength(0);
  });

  it('saves blocked-page appearance friction-free while rejecting unsafe image URLs and SVG data URLs', async () => {
    mountRouter();
    const pinHash = await sha256Hex('1122');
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

    const validRes = await sendRequest('UPDATE_BLOCKED_PAGE_APPEARANCE', {
      appearance: {
        mode: 'preset',
        presetId: 'rabbit-hole',
        customImageDataUrl: null,
        customImageUrl: 'https://example.com/focus.png',
        customHeadline: 'Stay Focused',
        customMessage: 'You got this.',
        showOnDailyLimit: true,
        showOnFullSiteBlock: true,
      },
    });
    expect(validRes.ok).toBe(true);
    const updated = await store.getSettings();
    expect(updated.blockedPageAppearance).toMatchObject({
      mode: 'preset',
      presetId: 'rabbit-hole',
      customHeadline: 'Stay Focused',
      showOnFullSiteBlock: true,
    });

    // Reject javascript: URL
    const badJsUrl = await sendRequest('UPDATE_BLOCKED_PAGE_APPEARANCE', {
      appearance: {
        ...updated.blockedPageAppearance!,
        mode: 'custom_url',
        customImageUrl: 'javascript:alert(1)',
      },
    });
    expect(badJsUrl.ok).toBe(false);

    // Reject SVG data URL (XSS risk)
    const badSvgDataUrl = await sendRequest('UPDATE_BLOCKED_PAGE_APPEARANCE', {
      appearance: {
        ...updated.blockedPageAppearance!,
        mode: 'custom_upload',
        customImageDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      },
    });
    expect(badSvgDataUrl.ok).toBe(false);
  });

  it('supports password-protected website access with Friction Lock gating, PIN fallback, rate limiting, same-domain sender scoping, revocation, and secret-free export', async () => {
    mountRouter();

    const frictionPinHash = await sha256Hex('2468');
    const sitePassHash = await sha256Hex('letmein');
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: frictionPinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    // Enabling siteAccess while Friction Lock is active is blocked
    const lockedEnable = await sendRequest('UPDATE_SITE_ACCESS', { enabled: true });
    expect(lockedEnable.ok).toBe(false);
    if (!lockedEnable.ok) {
      expect(lockedEnable.error).toBe('LOCKED_BY_FRICTION');
    }

    // Setting/overwriting passwordHash over Friction PIN fallback while locked is blocked
    const lockedSetPassword = await sendRequest('UPDATE_SITE_ACCESS', {
      passwordHash: sitePassHash,
    });
    expect(lockedSetPassword.ok).toBe(false);
    if (!lockedSetPassword.ok) {
      expect(lockedSetPassword.error).toBe('LOCKED_BY_FRICTION');
    }

    // Unlock Friction Lock -> enable siteAccess with Friction PIN fallback
    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    expect((await sendRequest('UPDATE_SITE_ACCESS', { enabled: true })).ok).toBe(true);

    // Export must NEVER include passwordHash
    const exported = await store.exportConfig({ now: fixedNow });
    expect(exported.data.settings.siteAccess).toBeDefined();
    expect('passwordHash' in (exported.data.settings.siteAccess ?? {})).toBe(false);

    // Unlocking via Friction Lock PIN fallback succeeds
    const fallbackUnlock = await sendRequest('UNLOCK_SITE_TEMPORARILY', {
      domain: 'espn.com',
      password: '2468',
      durationMinutes: 15,
    });
    expect(fallbackUnlock.ok).toBe(true);
    if (fallbackUnlock.ok) {
      expect(fallbackUnlock.data.activeUnlocks).toHaveLength(1);
      expect(fallbackUnlock.data.unlock.domain).toBe('espn.com');
    }

    // Set dedicated password -> old Friction PIN no longer works
    expect(
      (await sendRequest('UPDATE_SITE_ACCESS', { passwordHash: sitePassHash })).ok,
    ).toBe(true);
    const wrongFallback = await sendRequest('UNLOCK_SITE_TEMPORARILY', {
      domain: 'espn.com',
      password: '2468',
    });
    expect(wrongFallback.ok).toBe(false);
    if (!wrongFallback.ok) {
      expect(wrongFallback.error).toBe('INVALID_PIN');
    }

    // Revoke active unlock
    const revokeRes = await sendRequest('REVOKE_SITE_UNLOCK', { domain: 'espn.com' });
    expect(revokeRes.ok).toBe(true);
    if (revokeRes.ok) {
      expect(revokeRes.data.activeUnlocks).toHaveLength(0);
    }

    // Cross-domain web tab sender rejected on UNLOCK_SITE_TEMPORARILY
    const listeners: Array<
      (msg: unknown, sender: Browser.runtime.MessageSender, sendResponse: (r: unknown) => void) => unknown
    > = [];
    const addListenerSpy = vi
      .spyOn(fakeBrowser.runtime.onMessage, 'addListener')
      .mockImplementation((fn) => {
        listeners.push(fn as typeof listeners[number]);
      });
    unsub?.();
    mountRouter();
    const crossOriginResp = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      listeners[0]!(
        {
          kind: 'FL_REQUEST',
          type: 'UNLOCK_SITE_TEMPORARILY',
          payload: { domain: 'espn.com', password: 'letmein' },
        },
        {
          tab: { id: 9, url: 'https://evil.example/' } as Browser.tabs.Tab,
          url: 'https://evil.example/',
        },
        (r) => resolve(r as { ok: boolean; error?: string }),
      );
    });
    addListenerSpy.mockRestore();
    unsub?.();
    mountRouter();
    expect(crossOriginResp.ok).toBe(false);
    expect(crossOriginResp.error).toBe('FORBIDDEN_SENDER');

    // Rate-limit after 5 consecutive wrong password attempts (1 already recorded above + 4 more)
    for (let i = 0; i < 4; i += 1) {
      const attempt = await sendRequest('UNLOCK_SITE_TEMPORARILY', {
        domain: 'espn.com',
        password: 'wrong',
      });
      expect(attempt.ok).toBe(false);
    }
    const blockedAttempt = await sendRequest('UNLOCK_SITE_TEMPORARILY', {
      domain: 'espn.com',
      password: 'letmein',
    });
    expect(blockedAttempt.ok).toBe(false);
    if (!blockedAttempt.ok) {
      expect(blockedAttempt.error).toBe('RATE_LIMITED');
    }

    // Advance past 60s lockout -> valid dedicated password succeeds
    fixedNow = new Date(fixedNow.getTime() + PIN_LOCKOUT_MS + 1000);
    const okUnlock = await sendRequest('UNLOCK_SITE_TEMPORARILY', {
      domain: 'espn.com',
      password: 'letmein',
      durationMinutes: 30,
    });
    expect(okUnlock.ok).toBe(true);
  });

  it('enforces Friction Lock on Whitelist-Only Mode loosening, validates redirectUrl, and round-trips export/import', async () => {
    mountRouter();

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

    // Rejects unsafe redirectUrl
    const badRedirect = await sendRequest('UPDATE_WHITELIST_ONLY_MODE', {
      redirectUrl: 'javascript:alert(1)',
    });
    expect(badRedirect.ok).toBe(false);
    if (!badRedirect.ok) {
      expect(badRedirect.error).toBe('INVALID_PAYLOAD');
    }

    // Enabling Whitelist-Only Mode while locked is allowed (tightening)
    const enableRes = await sendRequest('UPDATE_WHITELIST_ONLY_MODE', {
      enabled: true,
      allowLocalhost: false,
      redirectUrl: null,
    });
    expect(enableRes.ok).toBe(true);

    // Disabling, enabling allowLocalhost, or changing redirectUrl while locked are blocked
    const disableLocked = await sendRequest('UPDATE_WHITELIST_ONLY_MODE', {
      enabled: false,
    });
    expect(disableLocked.ok).toBe(false);
    if (!disableLocked.ok) expect(disableLocked.error).toBe('LOCKED_BY_FRICTION');

    const localhostLocked = await sendRequest('UPDATE_WHITELIST_ONLY_MODE', {
      allowLocalhost: true,
    });
    expect(localhostLocked.ok).toBe(false);
    if (!localhostLocked.ok) expect(localhostLocked.error).toBe('LOCKED_BY_FRICTION');

    const redirectLocked = await sendRequest('UPDATE_WHITELIST_ONLY_MODE', {
      redirectUrl: 'https://en.wikipedia.org/',
    });
    expect(redirectLocked.ok).toBe(false);
    if (!redirectLocked.ok) expect(redirectLocked.error).toBe('LOCKED_BY_FRICTION');

    // Export/Import preserves whitelistOnlyMode cleanly
    const exported = await store.exportConfig({ now: fixedNow });
    expect(exported.data.settings.whitelistOnlyMode).toEqual({
      enabled: true,
      allowLocalhost: false,
      redirectUrl: null,
    });

    // Unlock via PIN -> changing settings and disabling succeed
    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    const updateUnlocked = await sendRequest('UPDATE_WHITELIST_ONLY_MODE', {
      allowLocalhost: true,
      redirectUrl: 'https://en.wikipedia.org/',
    });
    expect(updateUnlocked.ok).toBe(true);
    if (updateUnlocked.ok) {
      expect(updateUnlocked.data.whitelistOnlyMode).toEqual({
        enabled: true,
        allowLocalhost: true,
        redirectUrl: 'https://en.wikipedia.org/',
      });
    }

    const disableUnlocked = await sendRequest('UPDATE_WHITELIST_ONLY_MODE', {
      enabled: false,
    });
    expect(disableUnlocked.ok).toBe(true);
    if (disableUnlocked.ok) {
      expect(disableUnlocked.data.whitelistOnlyMode?.enabled).toBe(false);
    }
  });

  it('normalizes scheduled browser-wide blockedDomains, blocks tampering under Friction Lock, and round-trips export', async () => {
    mountRouter();

    // Rejects invalid scheduled domain / redirect URL
    const badDomain = await sendRequest('UPSERT_SCHEDULE', {
      schedule: {
        id: 'sched-bad',
        name: 'Bad',
        profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
        daysOfWeek: [1],
        startTime: '09:00',
        endTime: '10:00',
        enabled: false,
        blockedDomains: [{ domain: 'chrome://extensions', matchSubdomains: true }],
      },
    });
    expect(badDomain.ok).toBe(false);

    // Valid disabled schedule with normalized domain + pathPrefix + redirectUrl
    const saved = await sendRequest('UPSERT_SCHEDULE', {
      schedule: {
        id: 'sched-bw',
        name: 'Work Block',
        profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
        daysOfWeek: [1, 2],
        startTime: '09:00',
        endTime: '12:00',
        enabled: false,
        blockedDomains: [
          {
            domain: 'WWW.ESPN.COM/NBA/',
            matchSubdomains: true,
            redirectUrl: 'https://en.wikipedia.org',
          },
          {
            domain: 'espn.com',
            pathPrefix: '/nba/',
            matchSubdomains: true,
          },
        ],
        enableWhitelistOnly: true,
      },
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data[0]?.blockedDomains).toEqual([
      {
        domain: 'espn.com',
        pathPrefix: '/nba',
        matchSubdomains: true,
        redirectUrl: 'https://en.wikipedia.org/',
      },
    ]);
    expect(saved.data[0]?.enableWhitelistOnly).toBe(true);

    // Round-trip via JSON export
    const exported = await store.exportConfig({ now: fixedNow });
    expect(exported.data.schedules[0]?.blockedDomains?.[0]?.domain).toBe('espn.com');
    expect(exported.data.schedules[0]?.enableWhitelistOnly).toBe(true);

    // Arm Friction Lock -> enabling while stripping blockedDomains or enableWhitelistOnly is blocked
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: await sha256Hex('2468'),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    const tamperEnable = await sendRequest('UPSERT_SCHEDULE', {
      schedule: {
        ...saved.data[0]!,
        enabled: true,
        blockedDomains: [],
      },
    });
    expect(tamperEnable.ok).toBe(false);
    if (!tamperEnable.ok) {
      expect(tamperEnable.error).toBe('LOCKED_BY_FRICTION');
    }

    // Pure enable keeping identical browser-wide rules succeeds
    const pureEnable = await sendRequest('UPSERT_SCHEDULE', {
      schedule: {
        ...saved.data[0]!,
        enabled: true,
      },
    });
    expect(pureEnable.ok).toBe(true);
  });

  it('handles UPDATE_POMODORO_CONFIG, POMODORO_CONTROL lifecycle, Friction Lock gating on strict focus abort, and export round-trip', async () => {
    mountRouter();

    // Update Pomodoro config with strictBlockDuringFocus enabled
    const cfgRes = await sendRequest('UPDATE_POMODORO_CONFIG', {
      workMinutes: 30,
      shortBreakMinutes: 5,
      strictBlockDuringFocus: true,
      pauseBlockingOnBreak: false,
    });
    expect(cfgRes.ok).toBe(true);

    // Export round-trip includes pomodoro config
    const exported = await store.exportConfig({ now: fixedNow });
    expect(exported.data.settings.pomodoro?.workMinutes).toBe(30);
    expect(exported.data.settings.pomodoro?.strictBlockDuringFocus).toBe(true);

    // Reject missing focusProfileId
    const badProfile = await sendRequest('UPDATE_POMODORO_CONFIG', {
      focusProfileId: 'does-not-exist',
    });
    expect(badProfile.ok).toBe(false);
    if (!badProfile.ok) {
      expect(badProfile.error).toBe('PROFILE_NOT_FOUND');
    }

    // Start strict focus session
    const started = await sendRequest('POMODORO_CONTROL', { action: 'START' });
    expect(started.ok).toBe(true);
    if (started.ok) {
      expect(started.data.phase).toBe('WORK');
      expect(started.data.status).toBe('RUNNING');
      expect(started.data.remainingSeconds).toBe(30 * 60);
    }

    // Arm Friction Lock -> aborting strict WORK or enabling pauseBlockingOnBreak is blocked
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: await sha256Hex('2468'),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    const stopLocked = await sendRequest('POMODORO_CONTROL', { action: 'STOP' });
    expect(stopLocked.ok).toBe(false);
    if (!stopLocked.ok) expect(stopLocked.error).toBe('LOCKED_BY_FRICTION');

    const startOverwriteLocked = await sendRequest('POMODORO_CONTROL', {
      action: 'START',
      workMinutes: 1,
    });
    expect(startOverwriteLocked.ok).toBe(false);
    if (!startOverwriteLocked.ok) {
      expect(startOverwriteLocked.error).toBe('LOCKED_BY_FRICTION');
    }

    // Setting a looser focusProfileId than the active profile while locked is blocked
    const justVideo = await store.getProfile(BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO);
    await store.saveSettings({
      ...(await store.getSettings()),
      activeProfileId: justVideo!.id,
    });
    const looserProfileLocked = await sendRequest('UPDATE_POMODORO_CONFIG', {
      focusProfileId: BUILT_IN_PROFILE_IDS.DEFAULT,
    });
    expect(looserProfileLocked.ok).toBe(false);
    if (!looserProfileLocked.ok) {
      expect(looserProfileLocked.error).toBe('LOCKED_BY_FRICTION');
    }

    const disableStrictLocked = await sendRequest('UPDATE_POMODORO_CONFIG', {
      strictBlockDuringFocus: false,
    });
    expect(disableStrictLocked.ok).toBe(false);
    if (!disableStrictLocked.ok) expect(disableStrictLocked.error).toBe('LOCKED_BY_FRICTION');

    const enableBreakPauseLocked = await sendRequest('UPDATE_POMODORO_CONFIG', {
      pauseBlockingOnBreak: true,
    });
    expect(enableBreakPauseLocked.ok).toBe(false);
    if (!enableBreakPauseLocked.ok) expect(enableBreakPauseLocked.error).toBe('LOCKED_BY_FRICTION');

    // Unlock via PIN -> pause, resume, and stop succeed
    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    expect((await sendRequest('POMODORO_CONTROL', { action: 'PAUSE' })).ok).toBe(true);
    expect((await sendRequest('POMODORO_CONTROL', { action: 'RESUME' })).ok).toBe(true);
    const stopped = await sendRequest('POMODORO_CONTROL', { action: 'STOP' });
    expect(stopped.ok).toBe(true);
    if (stopped.ok) {
      expect(stopped.data.phase).toBe('IDLE');
    }
  });

  it('handles SET_WEB_USAGE_TRACKING, clears fl:web_usage on CLEAR_ANALYTICS, and round-trips export/import', async () => {
    mountRouter();

    await store.recordDomainUsage('github.com', 180, true, fixedNow);
    const optOut = await sendRequest('SET_WEB_USAGE_TRACKING', { enabled: false });
    expect(optOut.ok).toBe(true);
    if (optOut.ok) {
      expect(optOut.data.trackBrowserWideUsage).toBe(false);
    }

    const exported = await store.exportConfig({
      includeAnalytics: true,
      now: fixedNow,
    });
    expect(exported.data.settings.trackBrowserWideUsage).toBe(false);
    expect(exported.data.webUsage?.['2026-12-20:github.com']?.seconds).toBe(180);

    const cleared = await sendRequest('CLEAR_ANALYTICS');
    expect(cleared.ok).toBe(true);
    expect(await store.getWebUsage()).toEqual({});

    const importRes = await sendRequest('IMPORT_CONFIG', { payload: exported });
    expect(importRes.ok).toBe(true);
    expect((await store.getSettings()).trackBrowserWideUsage).toBe(false);
    expect((await store.getWebUsage())['2026-12-20:github.com']?.seconds).toBe(180);
  });

  it('enforces Friction Lock on Adult Content Blocking loosening, validates redirectUrl, and round-trips export/import', async () => {
    mountRouter();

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

    // Rejects invalid redirectUrl
    const badRedirect = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      redirectUrl: 'javascript:alert(1)',
    });
    expect(badRedirect.ok).toBe(false);
    if (!badRedirect.ok) expect(badRedirect.error).toBe('INVALID_PAYLOAD');

    // Enabling & tightening while locked is allowed
    const enableRes = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      enabled: true,
      allowExceptions: false,
    });
    expect(enableRes.ok).toBe(true);

    // Disabling or loosening sub-toggles while locked is blocked
    const disableLocked = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      enabled: false,
    });
    expect(disableLocked.ok).toBe(false);
    if (!disableLocked.ok) expect(disableLocked.error).toBe('LOCKED_BY_FRICTION');

    const safeSearchOffLocked = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      enforceSafeSearch: false,
    });
    expect(safeSearchOffLocked.ok).toBe(false);
    if (!safeSearchOffLocked.ok) {
      expect(safeSearchOffLocked.error).toBe('LOCKED_BY_FRICTION');
    }

    const allowExLocked = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      allowExceptions: true,
    });
    expect(allowExLocked.ok).toBe(false);
    if (!allowExLocked.ok) expect(allowExLocked.error).toBe('LOCKED_BY_FRICTION');

    // Export/import preserves adultContent config
    const exported = await store.exportConfig({ now: fixedNow });
    expect(exported.data.settings.adultContent).toMatchObject({
      enabled: true,
      allowExceptions: false,
      enforceSafeSearch: true,
    });

    // Unlock -> disabling and setting redirectUrl succeed
    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    const updated = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      enabled: false,
      redirectUrl: 'https://en.wikipedia.org/',
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.adultContent?.enabled).toBe(false);
      expect(updated.data.adultContent?.redirectUrl).toBe('https://en.wikipedia.org/');
    }
  });

  it('handles UPDATE_TRACKING_MONITOR_CONFIG, GET_TAB_TRACKER_SNAPSHOT, CLEAR_TRACKER_LOG, and export round-trip', async () => {
    mountRouter();

    const cfgRes = await sendRequest('UPDATE_TRACKING_MONITOR_CONFIG', {
      enabled: true,
      blockDetectedTrackers: true,
      stripTrackingParams: true,
    });
    expect(cfgRes.ok).toBe(true);
    if (cfgRes.ok) {
      expect(cfgRes.data.trackingMonitor).toEqual({
        enabled: true,
        blockDetectedTrackers: true,
        stripTrackingParams: true,
      });
    }

    await store.recordTrackerEventsBatch(
      [
        {
          siteDomain: 'news.example.com',
          totalDetections: 3,
          blockedDetections: 3,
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

    const exported = await store.exportConfig({
      includeAnalytics: true,
      now: fixedNow,
    });
    expect(exported.data.settings.trackingMonitor?.blockDetectedTrackers).toBe(true);
    expect(exported.data.trackerLog?.['2026-12-20:news.example.com']?.totalDetections).toBe(3);

    const snap = await sendRequest('GET_TAB_TRACKER_SNAPSHOT', { tabId: 99 });
    expect(snap.ok).toBe(true);

    const cleared = await sendRequest('CLEAR_TRACKER_LOG');
    expect(cleared.ok).toBe(true);
    expect(await store.getTrackerLog()).toEqual({});
  });

  it('gates threat protection loosening and false-positive exceptions behind Friction Lock and round-trips threatLog', async () => {
    mountRouter();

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

    const lockedDisable = await sendRequest('UPDATE_THREAT_PROTECTION_CONFIG', {
      enabled: false,
    });
    expect(lockedDisable.ok).toBe(false);
    if (!lockedDisable.ok) {
      expect(lockedDisable.error).toBe('LOCKED_BY_FRICTION');
    }

    const lockedTrust = await sendRequest('ALLOW_THREAT_DOMAIN_EXCEPTION', {
      domain: 'phishing.focuslayer.test',
    });
    expect(lockedTrust.ok).toBe(false);
    if (!lockedTrust.ok) {
      expect(lockedTrust.error).toBe('LOCKED_BY_FRICTION');
    }

    // Unlock and allow false-positive exception
    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    const trustRes = await sendRequest('ALLOW_THREAT_DOMAIN_EXCEPTION', {
      domain: 'phishing.focuslayer.test',
    });
    expect(trustRes.ok).toBe(true);
    expect(
      (await store.getDomainExceptions()).some(
        (e) => e.domain === 'phishing.focuslayer.test',
      ),
    ).toBe(true);

    await store.recordThreatEventsBatch(
      [
        {
          id: 't-export',
          timestamp: fixedNow.toISOString(),
          dateKey: '2026-12-20',
          domain: 'malware.focuslayer.test',
          sanitizedUrl: 'https://malware.focuslayer.test/',
          category: 'malware',
          severity: 'high',
          rule: 'catalog_domain',
          label: 'Known malware domain',
          source: 'navigation',
          action: 'blocked',
        },
      ],
      fixedNow,
    );

    const exported = await store.exportConfig({
      includeAnalytics: true,
      now: fixedNow,
    });
    expect(exported.data.threatLog?.events).toHaveLength(1);

    const ackRes = await sendRequest('DISMISS_THREAT_ALERTS');
    expect(ackRes.ok).toBe(true);
    if (ackRes.ok) {
      expect(ackRes.data.lastAcknowledgedAt).not.toBeNull();
    }

    const clearRes = await sendRequest('CLEAR_THREAT_LOG');
    expect(clearRes.ok).toBe(true);
    expect((await store.getThreatLog()).events).toHaveLength(0);
  });

  it('gates disabling blockIncognito behind Friction Lock and reports GET_INCOGNITO_STATUS', async () => {
    mountRouter();

    const pinHash = await sha256Hex('2468');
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
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    const lockedOff = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      blockIncognito: false,
    });
    expect(lockedOff.ok).toBe(false);
    if (!lockedOff.ok) {
      expect(lockedOff.error).toBe('LOCKED_BY_FRICTION');
    }

    const status = await sendRequest('GET_INCOGNITO_STATUS');
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(status.data.blockIncognitoActive).toBe(true);
      expect(typeof status.data.allowed).toBe('boolean');
    }

    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    const unlockedOff = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      blockIncognito: false,
    });
    expect(unlockedOff.ok).toBe(true);
    if (unlockedOff.ok) {
      expect(unlockedOff.data.adultContent?.blockIncognito).toBe(false);
    }

    // Disabling scanPageContent while locked is also blocked by Friction Lock
    await sendRequest('LOCK_FRICTION_NOW');
    const scanLocked = await sendRequest('UPDATE_ADULT_CONTENT_CONFIG', {
      scanPageContent: false,
    });
    expect(scanLocked.ok).toBe(false);
    if (!scanLocked.ok) {
      expect(scanLocked.error).toBe('LOCKED_BY_FRICTION');
    }
  });

  it('reports whether OPEN_EXTENSION_SETTINGS succeeded or returns a manualHint on failure', async () => {
    mountRouter();

    const createSpy = vi
      .spyOn(fakeBrowser.tabs, 'create')
      .mockResolvedValueOnce(undefined);
    const okRes = await sendRequest('OPEN_EXTENSION_SETTINGS');
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data).toEqual({ opened: true });
    }

    createSpy.mockRejectedValueOnce(new Error('Disallowed URL'));
    const fallbackRes = await sendRequest('OPEN_EXTENSION_SETTINGS');
    expect(fallbackRes.ok).toBe(true);
    if (fallbackRes.ok) {
      expect(fallbackRes.data.opened).toBe(false);
      expect(fallbackRes.data.manualHint).toBeTruthy();
    }
    createSpy.mockRestore();
  });

  it('handles suspicious email monitoring config, webmail sender validation, dedup, trust, dismiss, and clear', async () => {
    let capturedListener:
      | ((
          message: unknown,
          sender: Browser.runtime.MessageSender,
          sendResponse: (resp: unknown) => void,
        ) => unknown)
      | undefined;
    const addListenerSpy = vi
      .spyOn(fakeBrowser.runtime.onMessage, 'addListener')
      .mockImplementation((fn) => {
        capturedListener = fn as typeof capturedListener;
      });
    mountRouter();
    addListenerSpy.mockRestore();

    const dispatchWithSender = (
      type: string,
      payload: unknown,
      sender: Browser.runtime.MessageSender,
    ) =>
      new Promise<{ ok: boolean; data?: unknown }>((resolve) => {
        capturedListener?.(
          { kind: 'FL_REQUEST', type, payload },
          sender,
          (r) => resolve(r as { ok: boolean; data?: unknown }),
        );
      });

    const emailPayload = {
      fingerprint: 'em-bbbb2222',
      provider: 'gmail',
      senderDomain: 'evil.example',
      senderMasked: 'x***@evil.example',
      subjectPreview: 'Fake PayPal',
      riskLevel: 'high',
      score: 80,
      reasons: ['Malicious link'],
      suspiciousLinkCount: 1,
      dangerousAttachmentCount: 0,
    };

    // Non-webmail sender is ignored safely
    const ignored = await dispatchWithSender(
      'REPORT_SUSPICIOUS_EMAIL',
      emailPayload,
      { tab: { id: 1, url: 'https://random.example/' } as Browser.tabs.Tab },
    );
    expect(ignored.ok).toBe(true);
    expect(ignored.data).toMatchObject({ recorded: false });

    // Valid webmail sender records once and deduplicates duplicate fingerprint
    const gmailSender = {
      tab: {
        id: 2,
        url: 'https://mail.google.com/mail/u/0/#inbox/123',
      } as Browser.tabs.Tab,
    };
    const first = await dispatchWithSender(
      'REPORT_SUSPICIOUS_EMAIL',
      emailPayload,
      gmailSender,
    );
    expect(first.ok).toBe(true);
    expect(first.data).toEqual({ recorded: true, unreadCount: 1 });

    const dup = await dispatchWithSender(
      'REPORT_SUSPICIOUS_EMAIL',
      emailPayload,
      gmailSender,
    );
    expect(dup.ok).toBe(true);
    expect(dup.data).toMatchObject({ recorded: false });

    // Re-mount on real fakeBrowser listener for sendRequest calls
    unsub?.();
    unsub = null;
    mountRouter();

    const trustRes = await sendRequest('TRUST_EMAIL_SENDER_DOMAIN', {
      domain: 'evil.example',
    });
    expect(trustRes.ok).toBe(true);
    if (trustRes.ok) {
      expect(trustRes.data.emailMonitor?.trustedSenderDomains).toContain(
        'evil.example',
      );
    }

    const updateTrusted = await sendRequest('UPDATE_EMAIL_MONITOR_CONFIG', {
      trustedSenderDomains: ['..', 'bad domain', 'https://Sub.Company.COM/path'],
    });
    expect(updateTrusted.ok).toBe(true);
    if (updateTrusted.ok) {
      expect(updateTrusted.data.emailMonitor?.trustedSenderDomains).toEqual([
        'sub.company.com',
      ]);
    }

    const lowScoreRes = await sendRequest('REPORT_SUSPICIOUS_EMAIL', {
      ...emailPayload,
      provider: 'gmail' as const,
      riskLevel: 'high' as const,
      score: 15,
    });
    expect(lowScoreRes.ok).toBe(false);

    const exported = await store.exportConfig({
      includeAnalytics: true,
      now: fixedNow,
    });
    expect(exported.data.emailAlertLog?.events).toHaveLength(1);

    expect((await sendRequest('DISMISS_EMAIL_ALERTS')).ok).toBe(true);
    expect((await sendRequest('CLEAR_EMAIL_ALERT_LOG')).ok).toBe(true);
    expect((await store.getEmailAlertLog()).events).toHaveLength(0);
  });

  it('handles PII leak monitoring config, hashed monitored identities, reporting, dedup, trust, dismiss, and clear', async () => {
    let capturedListener:
      | ((
          message: unknown,
          sender: Browser.runtime.MessageSender,
          sendResponse: (resp: unknown) => void,
        ) => unknown)
      | undefined;
    const addListenerSpy = vi
      .spyOn(fakeBrowser.runtime.onMessage, 'addListener')
      .mockImplementation((fn) => {
        capturedListener = fn as typeof capturedListener;
      });
    mountRouter();
    addListenerSpy.mockRestore();

    const dispatchWithSender = (
      type: string,
      payload: unknown,
      sender: Browser.runtime.MessageSender,
    ) =>
      new Promise<{ ok: boolean; data?: unknown }>((resolve) => {
        capturedListener?.(
          { kind: 'FL_REQUEST', type, payload },
          sender,
          (r) => resolve(r as { ok: boolean; data?: unknown }),
        );
      });

    const piiPayload = {
      leakType: 'credit_card',
      severity: 'high',
      source: 'clipboard_paste',
      label: 'Payment card number detected',
      redactedPreview: '****-****-****-4242',
    };

    const webSender = {
      tab: { id: 7, url: 'https://checkout.example/pay' } as Browser.tabs.Tab,
    };
    const first = await dispatchWithSender(
      'REPORT_PII_LEAK',
      piiPayload,
      webSender,
    );
    expect(first.ok).toBe(true);
    expect(first.data).toEqual({ recorded: true, unreadCount: 1 });

    const dup = await dispatchWithSender(
      'REPORT_PII_LEAK',
      piiPayload,
      webSender,
    );
    expect(dup.ok).toBe(true);
    expect(dup.data).toMatchObject({ recorded: false });

    // Localhost senders are ignored
    const localIgnored = await dispatchWithSender(
      'REPORT_PII_LEAK',
      piiPayload,
      { tab: { id: 8, url: 'http://localhost:3000/pay' } as Browser.tabs.Tab },
    );
    expect(localIgnored.ok).toBe(true);
    expect(localIgnored.data).toMatchObject({ recorded: false });

    // Respects scanForms: false and warnInsecureHttp: false
    const curSettings = await store.getSettings();
    await store.saveSettings({
      ...curSettings,
      piiMonitor: {
        ...curSettings.piiMonitor!,
        scanForms: false,
        warnInsecureHttp: false,
      },
    });
    const formOff = await dispatchWithSender(
      'REPORT_PII_LEAK',
      { ...piiPayload, redactedPreview: '****-****-****-1111' },
      webSender,
    );
    expect(formOff.data).toMatchObject({ recorded: false });
    const httpOff = await dispatchWithSender(
      'REPORT_PII_LEAK',
      {
        leakType: 'insecure_password',
        severity: 'high',
        source: 'form_input',
        label: 'Password field on HTTP page',
        redactedPreview: 'http://checkout.example',
      },
      webSender,
    );
    expect(httpOff.data).toMatchObject({ recorded: false });
    await store.saveSettings(curSettings);

    unsub?.();
    unsub = null;
    mountRouter();

    const addIdRes = await sendRequest('ADD_MONITORED_IDENTITY', {
      kind: 'email',
      value: 'Alice@Example.com',
    });
    expect(addIdRes.ok).toBe(true);
    const savedIdentities =
      (await store.getSettings()).piiMonitor?.monitoredIdentities ?? [];
    expect(savedIdentities).toHaveLength(1);
    expect(savedIdentities[0]?.maskedLabel).toBe('a***@example.com');
    expect(JSON.stringify(savedIdentities)).not.toContain('alice@example.com');
    expect(savedIdentities[0]?.valueHash).toMatch(/^[a-f0-9]{64}$/);

    // Exported backups must NEVER include monitoredIdentities
    const exportedBeforeRemove = await store.exportConfig({
      includeAnalytics: true,
      now: fixedNow,
    });
    expect(
      exportedBeforeRemove.data.settings.piiMonitor?.monitoredIdentities,
    ).toEqual([]);
    expect(exportedBeforeRemove.data.piiLeakLog?.events).toHaveLength(1);

    const removeIdRes = await sendRequest('REMOVE_MONITORED_IDENTITY', {
      id: savedIdentities[0]!.id,
    });
    expect(removeIdRes.ok).toBe(true);
    expect(
      (await store.getSettings()).piiMonitor?.monitoredIdentities ?? [],
    ).toHaveLength(0);

    const trustRes = await sendRequest('TRUST_PII_DOMAIN', {
      domain: 'checkout.example',
    });
    expect(trustRes.ok).toBe(true);
    expect(
      (await store.getSettings()).piiMonitor?.trustedDomains,
    ).toContain('checkout.example');

    const exported = await store.exportConfig({
      includeAnalytics: true,
      now: fixedNow,
    });
    expect(exported.data.piiLeakLog?.events).toHaveLength(1);

    expect((await sendRequest('DISMISS_PII_ALERTS')).ok).toBe(true);
    expect((await sendRequest('CLEAR_PII_LEAK_LOG')).ok).toBe(true);
    expect((await store.getPiiLeakLog()).events).toHaveLength(0);
  });

  it('acknowledges threat, email, and PII alerts together on DISMISS_ALL_SECURITY_ALERTS and rejects content script senders', async () => {
    let capturedListener:
      | ((
          message: unknown,
          sender: Browser.runtime.MessageSender,
          sendResponse: (resp: unknown) => void,
        ) => unknown)
      | undefined;
    const addListenerSpy = vi
      .spyOn(fakeBrowser.runtime.onMessage, 'addListener')
      .mockImplementation((fn) => {
        capturedListener = fn as typeof capturedListener;
      });
    mountRouter();
    addListenerSpy.mockRestore();

    const forbidden = await new Promise<{ ok: boolean; error?: string }>(
      (resolve) => {
        capturedListener?.(
          { kind: 'FL_REQUEST', type: 'DISMISS_ALL_SECURITY_ALERTS' },
          { tab: { id: 9, url: 'https://example.com/' } as Browser.tabs.Tab },
          (r) => resolve(r as { ok: boolean; error?: string }),
        );
      },
    );
    expect(forbidden.ok).toBe(false);
    expect(forbidden.error).toBe('FORBIDDEN_SENDER');

    unsub?.();
    unsub = null;
    mountRouter();

    const res = await sendRequest('DISMISS_ALL_SECURITY_ALERTS');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.dismissedAt).toBe(fixedNow.toISOString());
    }
    expect((await store.getThreatLog()).lastAcknowledgedAt).toBe(
      fixedNow.toISOString(),
    );
    expect((await store.getEmailAlertLog()).lastAcknowledgedAt).toBe(
      fixedNow.toISOString(),
    );
    expect((await store.getPiiLeakLog()).lastAcknowledgedAt).toBe(
      fixedNow.toISOString(),
    );
  });

  it('gates loosening UPDATE_INCOGNITO_BLOCKING_CONFIG behind Friction Lock and reports unified GET_INCOGNITO_STATUS', async () => {
    mountRouter();

    const pinHash = await sha256Hex('2468');
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      incognitoBlocking: {
        enabled: true,
        mode: 'close_windows',
        blockDuringSchedulesOnly: false,
        warnWhenPermissionMissing: true,
      },
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    const status = await sendRequest('GET_INCOGNITO_STATUS');
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(status.data.effectiveActive).toBe(true);
      expect(status.data.blockIncognitoActive).toBe(true);
      expect(status.data.mode).toBe('close_windows');
    }

    const lockedDisable = await sendRequest('UPDATE_INCOGNITO_BLOCKING_CONFIG', {
      enabled: false,
    });
    expect(lockedDisable.ok).toBe(false);
    if (!lockedDisable.ok) expect(lockedDisable.error).toBe('LOCKED_BY_FRICTION');

    const lockedDowngrade = await sendRequest('UPDATE_INCOGNITO_BLOCKING_CONFIG', {
      mode: 'enforce_rules',
    });
    expect(lockedDowngrade.ok).toBe(false);
    if (!lockedDowngrade.ok) expect(lockedDowngrade.error).toBe('LOCKED_BY_FRICTION');

    const lockedNarrow = await sendRequest('UPDATE_INCOGNITO_BLOCKING_CONFIG', {
      blockDuringSchedulesOnly: true,
    });
    expect(lockedNarrow.ok).toBe(false);
    if (!lockedNarrow.ok) expect(lockedNarrow.error).toBe('LOCKED_BY_FRICTION');

    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    const unlockedUpdate = await sendRequest('UPDATE_INCOGNITO_BLOCKING_CONFIG', {
      mode: 'block_page',
      blockDuringSchedulesOnly: true,
    });
    expect(unlockedUpdate.ok).toBe(true);
    if (unlockedUpdate.ok) {
      expect(unlockedUpdate.data.incognitoBlocking?.mode).toBe('block_page');
      expect(unlockedUpdate.data.incognitoBlocking?.blockDuringSchedulesOnly).toBe(true);
    }

    const idleScheduledStatus = await sendRequest('GET_INCOGNITO_STATUS');
    expect(idleScheduledStatus.ok).toBe(true);
    if (idleScheduledStatus.ok) {
      expect(idleScheduledStatus.data.effectiveActive).toBe(false);
      expect(idleScheduledStatus.data.blockIncognitoActive).toBe(false);
      expect(idleScheduledStatus.data.mode).toBe(null);
    }
  });

  it('gates UPDATE_TAMPER_PROTECTION_CONFIG and CLEAR_TAMPER_LOG behind Friction Lock and grants bypass on OPEN_EXTENSION_SETTINGS', async () => {
    const grantExtensionSettingsBypass = vi.fn();
    unsub?.();
    unsub = registerBackgroundMessageRouter({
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
      blocklistEngine: {
        syncRules: vi.fn(async () => {}),
        enforceOpenTabs: vi.fn(async () => 0),
        enforceIncognitoBlock: vi.fn(async () => 0),
        handleIncognitoWindowCreated: vi.fn(async () => false),
        handleIncognitoTabCreated: vi.fn(async () => false),
        handleTabCreated: vi.fn(async () => false),
        handleContentAdultDetected: vi.fn(async () => ({
          blocked: false,
          redirectUrl: null,
        })),
        handleTabUpdated: vi.fn(async () => false),
        grantExtensionSettingsBypass,
        getActiveTempUnlocks: vi.fn(async () => []),
        grantTempUnlock: vi.fn(async () => []),
        revokeTempUnlock: vi.fn(async () => []),
        handleExpiryAlarm: vi.fn(async () => []),
      },
      storageArea: fakeBrowser.storage.local,
      now: () => fixedNow,
    });

    const pinHash = await sha256Hex('2468');
    await store.saveSettings({
      ...(await store.getSettings()),
      tamperProtection: {
        enabled: true,
        blockExtensionsPage: true,
        blockDeveloperToolsPages: false,
        onlyWhileLockedOrScheduled: true,
        logTamperAttempts: true,
      },
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    const lockedDisable = await sendRequest('UPDATE_TAMPER_PROTECTION_CONFIG', {
      enabled: false,
    });
    expect(lockedDisable.ok).toBe(false);
    if (!lockedDisable.ok) expect(lockedDisable.error).toBe('LOCKED_BY_FRICTION');

    const lockedClear = await sendRequest('CLEAR_TAMPER_LOG');
    expect(lockedClear.ok).toBe(false);
    if (!lockedClear.ok) expect(lockedClear.error).toBe('LOCKED_BY_FRICTION');

    await store.recordTamperAttempt(
      {
        id: 'tp-lock-1',
        timestamp: fixedNow.toISOString(),
        dateKey: '2026-12-20',
        category: 'extensions_page',
        targetLabel: 'Browser Extensions Page',
        sanitizedUrl: 'chrome://extensions',
      },
      fixedNow,
    );
    expect((await sendRequest('CLEAR_ANALYTICS')).ok).toBe(true);
    expect((await store.getTamperLog()).events).toHaveLength(1);

    const createSpy = vi
      .spyOn(fakeBrowser.tabs, 'create')
      .mockResolvedValueOnce(undefined);
    const lockedOpenRes = await sendRequest('OPEN_EXTENSION_SETTINGS');
    expect(lockedOpenRes.ok).toBe(false);
    if (!lockedOpenRes.ok) expect(lockedOpenRes.error).toBe('LOCKED_BY_FRICTION');
    expect(grantExtensionSettingsBypass).not.toHaveBeenCalled();
    expect(createSpy).not.toHaveBeenCalled();

    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    const openRes = await sendRequest('OPEN_EXTENSION_SETTINGS');
    expect(openRes.ok).toBe(true);
    expect(grantExtensionSettingsBypass).toHaveBeenCalledTimes(1);
    createSpy.mockRestore();

    expect((await sendRequest('CLEAR_TAMPER_LOG')).ok).toBe(true);
    expect((await store.getTamperLog()).events).toHaveLength(0);
    const updated = await sendRequest('UPDATE_TAMPER_PROTECTION_CONFIG', {
      blockDeveloperToolsPages: true,
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.tamperProtection?.blockDeveloperToolsPages).toBe(true);
    }
  });

  it('handles sync endpoints and gates autoSync enable and SYNC_PULL_NOW behind Friction Lock', async () => {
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
    const { createSyncEngine } = await import('../syncEngine.ts');
    const syncEngine = createSyncEngine({
      store,
      syncArea,
      now: () => fixedNow,
    });
    unsub?.();
    unsub = registerBackgroundMessageRouter({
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
    });

    const initialStatus = await sendRequest('GET_SYNC_STATUS');
    expect(initialStatus.ok).toBe(true);
    if (initialStatus.ok) {
      expect(initialStatus.data.available).toBe(true);
      expect(initialStatus.data.remoteMeta).toBeNull();
    }

    const pushRes = await sendRequest('SYNC_PUSH_NOW');
    expect(pushRes.ok).toBe(true);

    const pinHash = await sha256Hex('2468');
    await store.saveSettings({
      ...(await store.getSettings()),
      frictionLock: {
        pinHash,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });

    const lockedAuto = await sendRequest('UPDATE_SYNC_CONFIG', {
      enabled: true,
      autoSync: true,
    });
    expect(lockedAuto.ok).toBe(false);
    if (!lockedAuto.ok) expect(lockedAuto.error).toBe('LOCKED_BY_FRICTION');

    const lockedPull = await sendRequest('SYNC_PULL_NOW');
    expect(lockedPull.ok).toBe(false);
    if (!lockedPull.ok) expect(lockedPull.error).toBe('LOCKED_BY_FRICTION');

    const lockedClearRemote = await sendRequest('SYNC_CLEAR_REMOTE');
    expect(lockedClearRemote.ok).toBe(false);
    if (!lockedClearRemote.ok) {
      expect(lockedClearRemote.error).toBe('LOCKED_BY_FRICTION');
    }

    // Even if autoSync was already true while enabled was false, turning enabled: true is gated
    await store.saveSettings({
      ...(await store.getSettings()),
      syncConfig: {
        enabled: false,
        autoSync: true,
        deviceLabel: 'Desk PC',
        lastSyncedAt: null,
        lastSyncDirection: null,
        lastSyncedChecksum: null,
        lastContentHash: null,
      },
    });
    const lockedEnableWithAuto = await sendRequest('UPDATE_SYNC_CONFIG', {
      enabled: true,
    });
    expect(lockedEnableWithAuto.ok).toBe(false);
    if (!lockedEnableWithAuto.ok) {
      expect(lockedEnableWithAuto.error).toBe('LOCKED_BY_FRICTION');
    }

    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    const unlockedAuto = await sendRequest('UPDATE_SYNC_CONFIG', {
      enabled: true,
      autoSync: true,
      deviceLabel: 'Desk PC',
    });
    expect(unlockedAuto.ok).toBe(true);
    expect((await sendRequest('SYNC_PULL_NOW')).ok).toBe(true);
    // importConfig clears unlockedUntil so Friction Lock re-arms after a pull
    const relockedClear = await sendRequest('SYNC_CLEAR_REMOTE');
    expect(relockedClear.ok).toBe(false);
    if (!relockedClear.ok) expect(relockedClear.error).toBe('LOCKED_BY_FRICTION');

    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '2468' })).ok,
    ).toBe(true);
    expect((await sendRequest('SYNC_CLEAR_REMOTE')).ok).toBe(true);

    const afterClear = await sendRequest('GET_SYNC_STATUS');
    expect(afterClear.ok).toBe(true);
    if (afterClear.ok) {
      expect(afterClear.data.remoteMeta).toBeNull();
    }
  });
});
