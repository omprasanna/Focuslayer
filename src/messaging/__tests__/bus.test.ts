import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  BUILT_IN_PROFILE_IDS,
  createStorageStore,
} from '../../storage/index.ts';
import {
  broadcastToMatchingTabs,
  broadcastToRuntime,
  onBroadcastEvent,
  registerRequestHandlers,
  sendRequest,
} from '../bus.ts';

describe('messaging bus', () => {
  const cleanups: Array<() => void> = [];
  let store: ReturnType<typeof createStorageStore>;

  beforeEach(async () => {
    fakeBrowser.reset();
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date('2026-12-20T10:00:00.000Z'));
  });

  afterEach(() => {
    while (cleanups.length > 0) {
      const cleanup = cleanups.pop();
      cleanup?.();
    }
    vi.restoreAllMocks();
  });

  it('round-trips typed requests and responses between caller and handler', async () => {
    cleanups.push(
      registerRequestHandlers({
        GET_EFFECTIVE_STATE: async () => ({
          ok: true,
          data: await store.getEffectiveState(),
        }),
        ACTIVATE_PROFILE: async ({ profileId }) =>
          store.activateProfile(profileId),
        UPDATE_RULE: async ({ profileId, platform, ruleKey, enabled }) =>
          store.updateRule(profileId, platform, ruleKey, enabled),
        RECORD_ANALYTICS_BATCH: async ({ events }) => {
          await store.recordAnalyticsBatch(events);
          return { ok: true, data: undefined };
        },
        EXPORT_CONFIG: async () => ({
          ok: true,
          data: await store.exportConfig(),
        }),
        IMPORT_CONFIG: async ({ payload }) => {
          const res = await store.importConfig(payload);
          if (!res.ok) {
            return { ok: false, error: res.error, message: res.message };
          }
          return { ok: true, data: res.data };
        },
      }),
    );

    const activateRes = await sendRequest('ACTIVATE_PROFILE', {
      profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
    });
    expect(activateRes.ok).toBe(true);

    const stateRes = await sendRequest('GET_EFFECTIVE_STATE', {
      platform: 'youtube',
    });
    expect(stateRes.ok).toBe(true);
    if (stateRes.ok) {
      expect(stateRes.data.effectiveProfileId).toBe(
        BUILT_IN_PROFILE_IDS.USER_MODE,
      );
    }

    const ruleRes = await sendRequest('UPDATE_RULE', {
      profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      platform: 'youtube',
      ruleKey: 'hide_shorts_home',
      enabled: true,
    });
    expect(ruleRes.ok).toBe(true);

    const batchRes = await sendRequest('RECORD_ANALYTICS_BATCH', {
      events: [{ platform: 'youtube', contentType: 'shorts', count: 3 }],
    });
    expect(batchRes.ok).toBe(true);

    const exportRes = await sendRequest('EXPORT_CONFIG');
    expect(exportRes.ok).toBe(true);
    if (exportRes.ok) {
      const importRes = await sendRequest('IMPORT_CONFIG', {
        payload: exportRes.data,
      });
      expect(importRes.ok).toBe(true);
    }
  });

  it('rejects malformed payloads with INVALID_PAYLOAD before invoking handler', async () => {
    const spy = vi.fn(async () => ({
      ok: true as const,
      data: await store.getSettings(),
    }));

    cleanups.push(
      registerRequestHandlers({
        SET_MODE: spy,
      }),
    );

    const badResponse = await fakeBrowser.runtime.sendMessage({
      kind: 'FL_REQUEST',
      type: 'SET_MODE',
      payload: { mode: 'INVALID_MODE' },
    });

    expect(spy).not.toHaveBeenCalled();
    expect(badResponse).toMatchObject({
      ok: false,
      error: 'INVALID_PAYLOAD',
    });
  });

  it('ignores non-FocusLayer messages cleanly', async () => {
    cleanups.push(
      registerRequestHandlers({
        SET_MODE: async ({ mode }) => ({
          ok: true,
          data: await store.setMode(mode),
        }),
      }),
    );

    const response = await fakeBrowser.runtime.sendMessage({
      unrelated: true,
    });
    expect(response).toBeUndefined();
  });

  it('delivers and validates broadcast events and supports unsubscribe', async () => {
    const receivedLimit = vi.fn();
    const receivedSchedule = vi.fn();
    const receivedZapper = vi.fn();
    const receivedState = vi.fn();

    cleanups.push(
      onBroadcastEvent('DAILY_LIMIT_REACHED', receivedLimit),
      onBroadcastEvent('SCHEDULE_STATE_CHANGED', receivedSchedule),
      onBroadcastEvent('TOGGLE_ZAPPER_OVERLAY', receivedZapper),
    );
    const unsubState = onBroadcastEvent('STATE_UPDATED', receivedState);

    const effectiveState = await store.getEffectiveState();
    await broadcastToRuntime('STATE_UPDATED', { effectiveState });
    await broadcastToRuntime('DAILY_LIMIT_REACHED', {
      platform: 'youtube',
      limitMinutes: 30,
    });
    await broadcastToRuntime('SCHEDULE_STATE_CHANGED', {
      activeScheduleName: 'Morning Deep Work',
      profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
    });
    await broadcastToRuntime('TOGGLE_ZAPPER_OVERLAY', { active: true });

    expect(receivedState).toHaveBeenCalledTimes(1);
    expect(receivedLimit).toHaveBeenCalledWith(
      { platform: 'youtube', limitMinutes: 30 },
      expect.anything(),
    );
    expect(receivedSchedule).toHaveBeenCalledWith(
      {
        activeScheduleName: 'Morning Deep Work',
        profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
      },
      expect.anything(),
    );
    expect(receivedZapper).toHaveBeenCalledWith(
      { active: true },
      expect.anything(),
    );

    // Unsubscribed listener no longer fires
    unsubState();
    await broadcastToRuntime('STATE_UPDATED', { effectiveState });
    expect(receivedState).toHaveBeenCalledTimes(1);

    // Malformed broadcast payload is ignored
    await fakeBrowser.runtime.sendMessage({
      kind: 'FL_EVENT',
      type: 'DAILY_LIMIT_REACHED',
      payload: { platform: 'invalid', limitMinutes: -5 },
    });
    expect(receivedLimit).toHaveBeenCalledTimes(1);

    // Malformed STATE_UPDATED effectiveState payload is rejected by schema
    const receivedStateStrict = vi.fn();
    cleanups.push(onBroadcastEvent('STATE_UPDATED', receivedStateStrict));
    await fakeBrowser.runtime.sendMessage({
      kind: 'FL_EVENT',
      type: 'STATE_UPDATED',
      payload: { effectiveState: {} },
    });
    expect(receivedStateStrict).not.toHaveBeenCalled();
  });

  it('normalizes void ApiResponse payloads stripped of undefined data by Chrome JSON serialization', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementationOnce(
      (async () => ({ ok: true })) as typeof fakeBrowser.runtime.sendMessage,
    );

    const res = await sendRequest('RECORD_ANALYTICS_BATCH', {
      events: [{ platform: 'youtube', contentType: 'shorts', count: 1 }],
    });

    expect(res).toEqual({ ok: true, data: undefined });
  });

  it('broadcasts concurrently to matching tabs and ignores failed deliveries', async () => {
    const baseTab = {
      index: 0,
      pinned: false,
      highlighted: false,
      windowId: 1,
      active: false,
      incognito: false,
      selected: false,
      discarded: false,
      autoDiscardable: true,
      frozen: false,
      lastAccessed: 0,
      groupId: -1,
    };
    const mockTabs = [
      { ...baseTab, id: 1, index: 0 },
      { ...baseTab, id: 2, index: 1 },
      { ...baseTab, index: 2 },
    ];
    vi.spyOn(fakeBrowser.tabs, 'query').mockImplementationOnce(
      (async () => mockTabs) as typeof fakeBrowser.tabs.query,
    );
    const sendTabSpy = vi
      .spyOn(fakeBrowser.tabs, 'sendMessage')
      .mockImplementationOnce((async () => undefined) as typeof fakeBrowser.tabs.sendMessage)
      .mockImplementationOnce((async () => {
        throw new Error('Receiving end does not exist');
      }) as typeof fakeBrowser.tabs.sendMessage);

    const delivered = await broadcastToMatchingTabs('TOGGLE_ZAPPER_OVERLAY', {
      active: true,
    });

    expect(delivered).toBe(1);
    expect(sendTabSpy).toHaveBeenCalledTimes(2);
  });
});
