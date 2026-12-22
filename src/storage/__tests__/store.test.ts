import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  CURRENT_SCHEMA_VERSION,
  PLATFORM_IDS,
  STORAGE_KEYS,
  type ContextProfile,
} from '../../types/index.ts';
import {
  BUILT_IN_PROFILE_IDS,
  createAllOffPlatformRules,
  createBuiltInProfiles,
  createStorageStore,
  getLocalDateKey,
  migrateRawStorage,
  validateImportPayload,
} from '../index.ts';

describe('storageStore', () => {
  const fixedNow = new Date(2026, 11, 20, 10, 30, 0); // Sun Dec 20 2026 10:30 local
  const fixedIso = fixedNow.toISOString();
  let store: ReturnType<typeof createStorageStore>;

  beforeEach(() => {
    fakeBrowser.reset();
    store = createStorageStore(fakeBrowser.storage.local);
  });

  it('initializes all 8 storage keys with safe defaults and is idempotent', async () => {
    const first = await store.initializeStorage(fixedNow);
    const rawKeys = Object.keys(await fakeBrowser.storage.local.get(null));

    for (const key of Object.values(STORAGE_KEYS)) {
      expect(rawKeys).toContain(key);
    }

    expect(first[STORAGE_KEYS.SETTINGS].schemaVersion).toBe(
      CURRENT_SCHEMA_VERSION,
    );
    expect(first[STORAGE_KEYS.SETTINGS].activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.DEFAULT,
    );
    expect(Object.keys(first[STORAGE_KEYS.PROFILES])).toEqual(
      expect.arrayContaining([
        BUILT_IN_PROFILE_IDS.DEFAULT,
        BUILT_IN_PROFILE_IDS.USER_MODE,
        BUILT_IN_PROFILE_IDS.CREATOR_MODE,
        BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO,
        BUILT_IN_PROFILE_IDS.NO_NUMBERS,
      ]),
    );

    // Mutate state and re-run initializeStorage — user edits must persist
    await store.activateProfile(BUILT_IN_PROFILE_IDS.CREATOR_MODE);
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
      createdAt: fixedIso,
      updatedAt: fixedIso,
    };
    await store.upsertProfile(customProfile);

    const second = await store.initializeStorage(fixedNow);
    expect(second[STORAGE_KEYS.SETTINGS].activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.CREATOR_MODE,
    );
    expect(second[STORAGE_KEYS.PROFILES]['deep-study']?.name).toBe('Deep Study');
  });

  it('migrates legacy v0 settings and prunes expired analytics safely', () => {
    const staleDate = new Date(2026, 8, 1); // > 84 days before Dec 20 2026
    const freshDate = new Date(2026, 11, 15);
    const staleKey = getLocalDateKey(staleDate);
    const freshKey = getLocalDateKey(freshDate);

    const result = migrateRawStorage(
      {
        [STORAGE_KEYS.SETTINGS]: {
          activeMode: 'CREATOR',
          activeProfileId: 'missing-legacy-profile',
        },
        [STORAGE_KEYS.ANALYTICS]: {
          [`${staleKey}:youtube:shorts`]: {
            id: `${staleKey}:youtube:shorts`,
            dateKey: staleKey,
            platform: 'youtube',
            contentType: 'shorts',
            hiddenCount: 12,
            redirectsBlocked: 0,
            estimatedSecondsSaved: 540,
          },
          [`${freshKey}:youtube:shorts`]: {
            id: `${freshKey}:youtube:shorts`,
            dateKey: freshKey,
            platform: 'youtube',
            contentType: 'shorts',
            hiddenCount: 5,
            redirectsBlocked: 0,
            estimatedSecondsSaved: 225,
          },
        },
      },
      fixedNow,
    );

    expect(result.fromVersion).toBe(0);
    expect(result.toVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(result.didMigrate).toBe(true);
    expect(result.migrated[STORAGE_KEYS.SETTINGS].activeMode).toBe('CREATOR');
    expect(result.migrated[STORAGE_KEYS.SETTINGS].activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.DEFAULT,
    );
    expect(
      Object.keys(result.migrated[STORAGE_KEYS.ANALYTICS]),
    ).toEqual([`${freshKey}:youtube:shorts`]);
  });

  it('falls back safely when a storage key is corrupted', async () => {
    await fakeBrowser.storage.local.set({
      [STORAGE_KEYS.SETTINGS]: 'corrupted-string',
      [STORAGE_KEYS.SCHEDULES]: { notAnArray: true },
    });

    const settings = await store.getSettings();
    const schedules = await store.getSchedules();

    expect(settings.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(settings.activeProfileId).toBe(BUILT_IN_PROFILE_IDS.DEFAULT);
    expect(schedules).toEqual([]);
  });

  it('switches profiles, updates rules, and rejects invalid profile/rule IDs', async () => {
    await store.initializeStorage(fixedNow);

    const missingProfileRes = await store.activateProfile('does-not-exist');
    expect(missingProfileRes.ok).toBe(false);
    if (!missingProfileRes.ok) {
      expect(missingProfileRes.error).toBe('PROFILE_NOT_FOUND');
    }

    const activateRes = await store.activateProfile(
      BUILT_IN_PROFILE_IDS.CREATOR_MODE,
    );
    expect(activateRes.ok).toBe(true);
    if (activateRes.ok) {
      expect(activateRes.data.activeMode).toBe('CREATOR');
      expect(activateRes.data.activeProfileId).toBe(
        BUILT_IN_PROFILE_IDS.CREATOR_MODE,
      );
    }

    const badRuleRes = await store.updateRule(
      BUILT_IN_PROFILE_IDS.DEFAULT,
      'youtube',
      'nonexistent_switch',
      true,
    );
    expect(badRuleRes.ok).toBe(false);
    if (!badRuleRes.ok) {
      expect(badRuleRes.error).toBe('INVALID_PAYLOAD');
    }

    const okRuleRes = await store.updateRule(
      BUILT_IN_PROFILE_IDS.DEFAULT,
      'youtube',
      'hide_shorts_home',
      true,
    );
    expect(okRuleRes.ok).toBe(true);
    if (okRuleRes.ok) {
      expect(okRuleRes.data.rules.youtube['hide_shorts_home']).toBe(true);
    }
  });

  it('cascades custom profile deletion and refuses deleting built-in profiles', async () => {
    await store.initializeStorage(fixedNow);

    const builtInDelete = await store.deleteProfile(
      BUILT_IN_PROFILE_IDS.USER_MODE,
    );
    expect(builtInDelete.ok).toBe(false);

    const custom: ContextProfile = {
      id: 'late-night',
      name: 'Late Night',
      baseMode: 'USER',
      isBuiltIn: false,
      visualModifiers: {
        stopAutoplay: true,
        blurThumbnails: true,
        grayscaleMode: true,
      },
      defaultRedirects: {},
      rules: createAllOffPlatformRules(),
      createdAt: fixedIso,
      updatedAt: fixedIso,
    };
    await store.upsertProfile(custom);
    await store.activateProfile('late-night');
    await store.upsertSchedule({
      id: 'sched-night',
      name: 'Night Wind Down',
      profileId: 'late-night',
      daysOfWeek: [0, 1, 2, 3, 4],
      startTime: '22:00',
      endTime: '06:00',
      enabled: true,
    });
    await store.upsertSchedule({
      id: 'sched-night-disabled',
      name: 'Disabled Wind Down',
      profileId: 'late-night',
      daysOfWeek: [5, 6],
      startTime: '23:00',
      endTime: '07:00',
      enabled: false,
    });

    const delRes = await store.deleteProfile('late-night');
    expect(delRes.ok).toBe(true);

    const settings = await store.getSettings();
    const schedules = await store.getSchedules();
    expect(settings.activeProfileId).toBe(BUILT_IN_PROFILE_IDS.DEFAULT);
    expect(schedules[0]?.enabled).toBe(false);
    expect(schedules[0]?.profileId).toBe(BUILT_IN_PROFILE_IDS.DEFAULT);
    expect(schedules[1]?.enabled).toBe(false);
    expect(schedules[1]?.profileId).toBe(BUILT_IN_PROFILE_IDS.DEFAULT);

    // Exporting after deleting a referenced custom profile must remain valid
    const exportedAfterDelete = await store.exportConfig({ now: fixedNow });
    expect(exportedAfterDelete.data.schedules).toHaveLength(2);
  });

  it('applies active same-day and overnight FocusSchedules in getEffectiveState', async () => {
    await store.initializeStorage(fixedNow);

    // Sunday 10:30 local -> matches 09:00-12:00 on day 0
    await store.upsertSchedule({
      id: 'sched-morning',
      name: 'Sunday Morning Focus',
      profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
      daysOfWeek: [0],
      startTime: '09:00',
      endTime: '12:00',
      enabled: true,
    });

    const activeState = await store.getEffectiveState({ now: fixedNow });
    expect(activeState.effectiveProfileId).toBe(BUILT_IN_PROFILE_IDS.USER_MODE);
    expect(activeState.activeScheduleName).toBe('Sunday Morning Focus');

    // Overnight schedule on Saturday 22:00 -> Sunday 06:00
    await store.deleteSchedule('sched-morning');
    await store.upsertSchedule({
      id: 'sched-overnight',
      name: 'Overnight Lock',
      profileId: BUILT_IN_PROFILE_IDS.NO_NUMBERS,
      daysOfWeek: [6], // Saturday
      startTime: '22:00',
      endTime: '06:00',
      enabled: true,
    });

    const sundayEarly = new Date(2026, 11, 20, 2, 0, 0);
    const overnightState = await store.getEffectiveState({ now: sundayEarly });
    expect(overnightState.effectiveProfileId).toBe(
      BUILT_IN_PROFILE_IDS.NO_NUMBERS,
    );
    expect(overnightState.activeScheduleName).toBe('Overnight Lock');
  });

  it('tracks daily limits with midnight reset and records analytics batches', async () => {
    await store.initializeStorage(fixedNow);

    await store.updateSiteLimit('youtube', 15, true, fixedNow);
    const updatedLimit = await store.incrementSiteUsage('youtube', 120, fixedNow);
    expect(updatedLimit.usedSecondsToday).toBe(120);

    const nextDay = new Date(2026, 11, 21, 8, 0, 0);
    const resetLimits = await store.resetStaleDailyLimits(nextDay);
    expect(resetLimits.youtube.usedSecondsToday).toBe(0);
    expect(resetLimits.youtube.lastResetDate).toBe(getLocalDateKey(nextDay));

    await store.recordAnalyticsBatch(
      [
        { platform: 'youtube', contentType: 'shorts', count: 4 },
        {
          platform: 'instagram',
          contentType: 'redirect',
          count: 1,
          isRedirect: true,
        },
      ],
      fixedNow,
    );

    const analytics = await store.getAnalytics();
    const dateKey = getLocalDateKey(fixedNow);
    expect(analytics[`${dateKey}:youtube:shorts`]?.hiddenCount).toBe(4);
    expect(analytics[`${dateKey}:instagram:redirect`]?.redirectsBlocked).toBe(1);
  });

  it('exports sanitized JSON config and round-trips imports cleanly', async () => {
    await store.initializeStorage(fixedNow);
    const localPinHash = 'a'.repeat(64);
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        ...settings.frictionLock,
        pinHash: localPinHash,
        unlockedUntil: Date.now() + 60_000,
      },
    });
    await store.updateSiteLimit('youtube', 20, true, fixedNow);
    await store.incrementSiteUsage('youtube', 300, fixedNow);
    await store.saveKeywords([
      {
        id: 'kw-1',
        pattern: 'spoiler',
        isRegex: false,
        platforms: ['ALL'],
        enabled: true,
        createdAt: fixedIso,
      },
    ]);

    const exported = await store.exportConfig({ now: fixedNow });

    // Security & runtime fields must be stripped on export
    expect('pinHash' in exported.data.settings.frictionLock).toBe(false);
    expect('unlockedUntil' in exported.data.settings.frictionLock).toBe(false);
    expect('usedSecondsToday' in exported.data.limits.youtube).toBe(false);
    expect('lastResetDate' in exported.data.limits.youtube).toBe(false);

    // Modify state, then import exported config back
    await store.saveKeywords([]);
    const importRes = await store.importConfig(exported, fixedNow);
    expect(importRes.ok).toBe(true);

    const restoredSettings = await store.getSettings();
    const restoredLimits = await store.getLimits(fixedNow);
    const restoredKeywords = await store.getKeywords();

    // Local pinHash preserved; unlockedUntil reset; limit usage reset to 0
    expect(restoredSettings.frictionLock.pinHash).toBe(localPinHash);
    expect(restoredSettings.frictionLock.unlockedUntil).toBeNull();
    expect(restoredLimits.youtube.dailyLimitMinutes).toBe(20);
    expect(restoredLimits.youtube.enabled).toBe(true);
    expect(restoredLimits.youtube.usedSecondsToday).toBe(0);
    expect(restoredKeywords).toHaveLength(1);
  });

  it('rejects malformed JSON imports without mutating existing storage', async () => {
    await store.initializeStorage(fixedNow);
    await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    const baseline = await store.exportConfig({ now: fixedNow });

    const invalidCases: Array<{ name: string; payload: unknown }> = [
      { name: 'null payload', payload: null },
      { name: 'primitive payload', payload: 'invalid' },
      {
        name: 'wrong app identifier',
        payload: { ...baseline, app: 'OtherExtension' },
      },
      {
        name: 'unsupported schema version',
        payload: { ...baseline, schemaVersion: 2 },
      },
      {
        name: 'forbidden pinHash inside exported frictionLock',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            settings: {
              ...baseline.data.settings,
              frictionLock: {
                ...baseline.data.settings.frictionLock,
                pinHash: 'b'.repeat(64),
              },
            },
          },
        },
      },
      {
        name: 'missing platform in limits',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            limits: Object.fromEntries(
              PLATFORM_IDS.filter((p) => p !== 'tiktok').map((p) => [
                p,
                baseline.data.limits[p],
              ]),
            ),
          },
        },
      },
      {
        name: 'dangling activeProfileId',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            settings: {
              ...baseline.data.settings,
              activeProfileId: 'nonexistent-profile',
            },
          },
        },
      },
      {
        name: 'invalid regex keyword filter',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            keywords: [
              {
                id: 'kw-bad',
                pattern: '[unclosed',
                isRegex: true,
                platforms: ['ALL'],
                enabled: true,
                createdAt: fixedIso,
              },
            ],
          },
        },
      },
      {
        name: 'invalid schedule time format',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            schedules: [
              {
                id: 'sched-bad',
                name: 'Bad Time',
                profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
                daysOfWeek: [1],
                startTime: '25:99',
                endTime: '10:00',
                enabled: true,
              },
            ],
          },
        },
      },
      {
        name: 'empty profiles map',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            profiles: {},
          },
        },
      },
      {
        name: 'unsafe javascript redirect URL',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            profiles: {
              ...baseline.data.profiles,
              [BUILT_IN_PROFILE_IDS.USER_MODE]: {
                ...baseline.data.profiles[BUILT_IN_PROFILE_IDS.USER_MODE]!,
                defaultRedirects: { youtube: 'javascript:alert(1)' },
              },
            },
          },
        },
      },
      {
        name: 'external https redirect URL',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            profiles: {
              ...baseline.data.profiles,
              [BUILT_IN_PROFILE_IDS.USER_MODE]: {
                ...baseline.data.profiles[BUILT_IN_PROFILE_IDS.USER_MODE]!,
                defaultRedirects: { youtube: 'https://evil.example/' },
              },
            },
          },
        },
      },
      {
        name: 'protocol-relative redirect URL',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            profiles: {
              ...baseline.data.profiles,
              [BUILT_IN_PROFILE_IDS.USER_MODE]: {
                ...baseline.data.profiles[BUILT_IN_PROFILE_IDS.USER_MODE]!,
                defaultRedirects: { youtube: '//evil.example/path' },
              },
            },
          },
        },
      },
      {
        name: 'mismatched settings schemaVersion',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            settings: {
              ...baseline.data.settings,
              schemaVersion: 999,
            },
          },
        },
      },
      {
        name: 'unknown extra field inside settings',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            settings: {
              ...baseline.data.settings,
              unexpectedField: true,
            },
          },
        },
      },
      {
        name: 'reserved __proto__ profile key',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            profiles: JSON.parse(
              JSON.stringify({
                ...baseline.data.profiles,
              }).replace(
                '{',
                `{"__proto__": ${JSON.stringify({
                  ...baseline.data.profiles[BUILT_IN_PROFILE_IDS.DEFAULT]!,
                  id: '__proto__',
                })},`,
              ),
            ),
          },
        },
      },
      {
        name: 'mismatched analytics map key',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            analytics: {
              '2026-12-20:youtube:shorts': {
                id: '2026-12-19:youtube:shorts',
                dateKey: '2026-12-20',
                platform: 'youtube',
                contentType: 'shorts',
                hiddenCount: 1,
                redirectsBlocked: 0,
                estimatedSecondsSaved: 45,
              },
            },
          },
        },
      },
      {
        name: 'profile key mismatch',
        payload: {
          ...baseline,
          data: {
            ...baseline.data,
            profiles: {
              'wrong-key': createBuiltInProfiles(fixedIso)[
                BUILT_IN_PROFILE_IDS.DEFAULT
              ]!,
            },
          },
        },
      },
    ];

    for (const testCase of invalidCases) {
      const validation = validateImportPayload(testCase.payload);
      expect(validation.ok, `Expected failure for: ${testCase.name}`).toBe(
        false,
      );
      if (!validation.ok) {
        expect(validation.issues.length).toBeGreaterThan(0);
      }

      const importRes = await store.importConfig(testCase.payload, fixedNow);
      expect(importRes.ok, `Expected import rejection for: ${testCase.name}`).toBe(
        false,
      );
      if (!importRes.ok) {
        expect(importRes.error).toBe('INVALID_PAYLOAD');
        expect(importRes.issues?.length).toBeGreaterThan(0);
      }
    }

    // Existing storage must remain untouched after all rejected imports
    const settingsAfter = await store.getSettings();
    expect(settingsAfter.activeProfileId).toBe(BUILT_IN_PROFILE_IDS.USER_MODE);
  });

  it('keeps fresh install unlocked and reflects friction lock states accurately', async () => {
    await store.initializeStorage(fixedNow);

    const freshState = await store.getEffectiveState({ now: fixedNow });
    expect(freshState.isFrictionLocked).toBe(false);

    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      frictionLock: {
        ...settings.frictionLock,
        cooldownSeconds: 60,
      },
    });
    expect(
      (await store.getEffectiveState({ now: fixedNow })).isFrictionLocked,
    ).toBe(true);

    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: 'c'.repeat(64),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    expect(
      (await store.getEffectiveState({ now: fixedNow })).isFrictionLocked,
    ).toBe(true);

    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: null,
        cooldownSeconds: 0,
        phraseLockEnabled: true,
        unlockedUntil: fixedNow.getTime() + 60_000,
      },
    });
    expect(
      (await store.getEffectiveState({ now: fixedNow })).isFrictionLocked,
    ).toBe(false);

    await store.saveSettings({
      ...settings,
      frictionLock: {
        pinHash: null,
        cooldownSeconds: 0,
        phraseLockEnabled: true,
        unlockedUntil: fixedNow.getTime() - 1,
      },
    });
    expect(
      (await store.getEffectiveState({ now: fixedNow })).isFrictionLocked,
    ).toBe(true);
  });

  it('guards profile lookups against prototype keys', async () => {
    await store.initializeStorage(fixedNow);

    expect(await store.getProfile('toString')).toBeUndefined();

    const activateRes = await store.activateProfile('toString');
    expect(activateRes.ok).toBe(false);
    if (!activateRes.ok) expect(activateRes.error).toBe('PROFILE_NOT_FOUND');

    const deleteRes = await store.deleteProfile('toString');
    expect(deleteRes.ok).toBe(false);
    if (!deleteRes.ok) expect(deleteRes.error).toBe('PROFILE_NOT_FOUND');

    const updateRes = await store.updateRule(
      'toString',
      'youtube',
      'hide_shorts_home',
      true,
    );
    expect(updateRes.ok).toBe(false);
    if (!updateRes.ok) expect(updateRes.error).toBe('PROFILE_NOT_FOUND');
  });

  it('validates site limits, usage deltas, and analytics batches', async () => {
    await store.initializeStorage(fixedNow);

    await expect(
      store.updateSiteLimit('youtube', 0, true, fixedNow),
    ).rejects.toThrow();
    await expect(
      store.updateSiteLimit('youtube', 1441, true, fixedNow),
    ).rejects.toThrow();

    await store.incrementSiteUsage('youtube', Number.NaN, fixedNow);
    await store.incrementSiteUsage('youtube', Number.POSITIVE_INFINITY, fixedNow);
    const limits = await store.getLimits(fixedNow);
    expect(limits.youtube.usedSecondsToday).toBe(0);

    await expect(
      store.recordAnalyticsBatch(
        [{ platform: 'youtube', contentType: 'shorts', count: 1.5 }],
        fixedNow,
      ),
    ).rejects.toThrow();
  });

  it('preserves valid custom profiles, v0 friction/intentionality, and repairs dangling schedules during migration', () => {
    const validCustom: ContextProfile = {
      id: 'valid-custom',
      name: 'Valid Custom',
      baseMode: 'USER',
      isBuiltIn: false,
      visualModifiers: {
        stopAutoplay: true,
        blurThumbnails: false,
        grayscaleMode: false,
      },
      defaultRedirects: { youtube: '/feed/subscriptions' },
      rules: createAllOffPlatformRules(),
      createdAt: fixedIso,
      updatedAt: fixedIso,
    };

    const preservedIntentionality = {
      enabled: true,
      delaySeconds: 5,
      platforms: ['youtube'],
      quickIntents: [{ id: 'search', label: 'Search', targetAction: 'SEARCH' }],
    };

    const preservedFrictionLock = {
      pinHash: 'd'.repeat(64),
      cooldownSeconds: 90,
      phraseLockEnabled: true,
      unlockedUntil: null,
    };

    const result = migrateRawStorage(
      {
        [STORAGE_KEYS.SETTINGS]: {
          activeMode: 'CREATOR',
          activeProfileId: 'valid-custom',
          intentionality: preservedIntentionality,
          frictionLock: preservedFrictionLock,
        },
        [STORAGE_KEYS.PROFILES]: {
          'valid-custom': validCustom,
          'corrupt-custom': { broken: true },
          'mismatched-key': { ...validCustom, id: 'other-id' },
        },
        [STORAGE_KEYS.SCHEDULES]: [
          {
            id: 'sched-dangling',
            name: 'Dangling Schedule',
            profileId: 'corrupt-custom',
            daysOfWeek: [1, 2],
            startTime: '09:00',
            endTime: '11:00',
            enabled: true,
          },
        ],
      },
      fixedNow,
    );

    expect(result.didMigrate).toBe(true);
    expect(result.migrated[STORAGE_KEYS.PROFILES]['valid-custom']?.name).toBe(
      'Valid Custom',
    );
    expect(result.migrated[STORAGE_KEYS.PROFILES]['corrupt-custom']).toBeUndefined();
    expect(result.migrated[STORAGE_KEYS.PROFILES]['mismatched-key']).toBeUndefined();
    expect(result.migrated[STORAGE_KEYS.SETTINGS].activeProfileId).toBe(
      'valid-custom',
    );
    expect(result.migrated[STORAGE_KEYS.SETTINGS].intentionality).toEqual(
      preservedIntentionality,
    );
    expect(result.migrated[STORAGE_KEYS.SETTINGS].frictionLock).toEqual(
      preservedFrictionLock,
    );
    expect(result.migrated[STORAGE_KEYS.SCHEDULES][0]).toMatchObject({
      id: 'sched-dangling',
      profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      enabled: false,
    });
  });

  it('rejects schedules referencing missing profiles and reserved prototype profile IDs', async () => {
    await store.initializeStorage(fixedNow);

    await expect(
      store.upsertSchedule({
        id: 'sched-orphan',
        name: 'Orphan Schedule',
        profileId: 'missing-profile-id',
        daysOfWeek: [1],
        startTime: '09:00',
        endTime: '10:00',
        enabled: true,
      }),
    ).rejects.toThrow("Referenced profile 'missing-profile-id' does not exist.");
    expect(await store.getSchedules()).toEqual([]);

    const template = createBuiltInProfiles(fixedIso)[BUILT_IN_PROFILE_IDS.DEFAULT]!;
    await expect(
      store.upsertProfile({ ...template, id: '__proto__', isBuiltIn: false }),
    ).rejects.toThrow();
    await expect(
      store.upsertProfile({ ...template, id: 'constructor', isBuiltIn: false }),
    ).rejects.toThrow();
  });

  it('serializes concurrent incrementSiteUsage and recordAnalyticsBatch writes without losing updates', async () => {
    await store.initializeStorage(fixedNow);

    await Promise.all(
      Array.from({ length: 10 }, () =>
        store.incrementSiteUsage('youtube', 10, fixedNow),
      ),
    );
    const limits = await store.getLimits(fixedNow);
    expect(limits.youtube.usedSecondsToday).toBe(100);

    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        store.recordAnalyticsBatch(
          [{ platform: 'youtube', contentType: 'shorts', count: idx + 1 }],
          fixedNow,
        ),
      ),
    );
    const analytics = await store.getAnalytics();
    const key = `${getLocalDateKey(fixedNow)}:youtube:shorts`;
    expect(analytics[key]?.hiddenCount).toBe(55);
  });

  it('backfills newly added block_entire_site switch on legacy stored profiles during migration', async () => {
    const initial = await store.initializeStorage(fixedNow);
    const legacyProfiles = structuredClone(initial['fl:profiles']);

    // Simulate an older install where block_entire_site did not exist yet
    for (const profile of Object.values(legacyProfiles)) {
      for (const platform of PLATFORM_IDS) {
        delete profile.rules[platform]['block_entire_site'];
      }
    }
    legacyProfiles['custom-study'] = {
      ...structuredClone(legacyProfiles[BUILT_IN_PROFILE_IDS.DEFAULT]!),
      id: 'custom-study',
      name: 'Study',
      isBuiltIn: false,
    };

    const { migrated, didMigrate } = migrateRawStorage(
      {
        ...initial,
        'fl:profiles': legacyProfiles,
      },
      fixedNow,
    );

    expect(didMigrate).toBe(true);
    for (const platform of PLATFORM_IDS) {
      expect(
        migrated['fl:profiles'][BUILT_IN_PROFILE_IDS.USER_MODE]?.rules[platform]['block_entire_site'],
      ).toBe(false);
      expect(
        migrated['fl:profiles'][BUILT_IN_PROFILE_IDS.CREATOR_MODE]?.rules[platform]['block_entire_site'],
      ).toBe(false);
      expect(
        migrated['fl:profiles'][BUILT_IN_PROFILE_IDS.DEFAULT]?.rules[platform]['block_entire_site'],
      ).toBe(false);
      expect(
        migrated['fl:profiles']['custom-study']?.rules[platform]['block_entire_site'],
      ).toBe(false);
    }
  });

  it('enables Intentionality Prompt when activating User Mode while preserving delay, platforms, and quickIntents', async () => {
    await store.initializeStorage(fixedNow);
    const before = await store.getSettings();
    const customIntentionality = {
      ...before.intentionality,
      enabled: false,
      delaySeconds: 7,
      platforms: ['youtube', 'instagram'] as const,
    };
    await store.saveSettings({
      ...before,
      intentionality: {
        ...customIntentionality,
        platforms: [...customIntentionality.platforms],
      },
    });

    const activated = await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    expect(activated.ok).toBe(true);
    if (!activated.ok) return;

    expect(activated.data.intentionality.enabled).toBe(true);
    expect(activated.data.intentionality.delaySeconds).toBe(7);
    expect(activated.data.intentionality.platforms).toEqual(['youtube', 'instagram']);
    expect(activated.data.intentionality.quickIntents).toEqual(before.intentionality.quickIntents);
  });

  it('backfills missing block_entire_site keys on legacy profiles during importConfig', async () => {
    await store.initializeStorage(fixedNow);
    const exported = await store.exportConfig({ now: fixedNow });
    const legacyExport = structuredClone(exported);

    for (const profile of Object.values(legacyExport.data.profiles)) {
      for (const platform of PLATFORM_IDS) {
        delete profile.rules[platform]['block_entire_site'];
      }
    }

    const result = await store.importConfig(legacyExport, fixedNow);
    expect(result.ok).toBe(true);

    const profiles = await store.getProfiles();
    for (const platform of PLATFORM_IDS) {
      expect(profiles[BUILT_IN_PROFILE_IDS.USER_MODE]?.rules[platform]['block_entire_site']).toBe(false);
      expect(profiles[BUILT_IN_PROFILE_IDS.DEFAULT]?.rules[platform]['block_entire_site']).toBe(false);
    }
  });

  it('enables Intentionality Prompt in effective state during an active scheduled User Mode block without mutating settings', async () => {
    await store.initializeStorage(fixedNow);
    const before = await store.getSettings();
    await store.saveSettings({
      ...before,
      activeProfileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      intentionality: { ...before.intentionality, enabled: false },
    });

    // fixedNow is Sunday/Monday depending on timezone — include all days for deterministic coverage
    await store.upsertSchedule({
      id: 'sched-user-mode',
      name: 'Focus Block',
      profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startTime: '09:00',
      endTime: '17:00',
      enabled: true,
    });

    const insideWindow = new Date(fixedNow);
    insideWindow.setHours(10, 0, 0, 0);
    const outsideWindow = new Date(fixedNow);
    outsideWindow.setHours(20, 0, 0, 0);

    const insideState = await store.getEffectiveState({ now: insideWindow });
    expect(insideState.effectiveProfileId).toBe(BUILT_IN_PROFILE_IDS.USER_MODE);
    expect(insideState.intentionality.enabled).toBe(true);

    const outsideState = await store.getEffectiveState({ now: outsideWindow });
    expect(outsideState.effectiveProfileId).toBe(BUILT_IN_PROFILE_IDS.DEFAULT);
    expect(outsideState.intentionality.enabled).toBe(false);

    // Persisted setting remains unchanged
    const after = await store.getSettings();
    expect(after.intentionality.enabled).toBe(false);
  });
});
