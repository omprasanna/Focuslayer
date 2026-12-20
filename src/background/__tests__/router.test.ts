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

    const unsupportedTab = await fakeBrowser.tabs.create({
      url: 'https://example.com/',
    });
    const zapBad = await sendRequest('START_ZAPPER_MODE', {
      tabId: unsupportedTab.id!,
    });
    expect(zapBad.ok).toBe(false);
    if (!zapBad.ok) {
      expect(zapBad.error).toBe('UNSUPPORTED_TAB');
    }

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

    // Unlock and verify RESET_ALL_SETTINGS clears state back to defaults
    expect(
      (await sendRequest('VERIFY_FRICTION_UNLOCK', { method: 'PIN', value: '7777' })).ok,
    ).toBe(true);
    const resetRes = await sendRequest('RESET_ALL_SETTINGS');
    expect(resetRes.ok).toBe(true);
    expect(await store.getKeywords()).toHaveLength(0);
    expect(await store.getZappedElements()).toHaveLength(0);
  });
});
