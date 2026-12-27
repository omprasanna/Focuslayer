import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStorageStore, type StorageAreaLike } from '../../storage/store.ts';
import { sha256Hex } from '../../utils/crypto.ts';
import {
  SYNC_CHUNK_PREFIX,
  SYNC_ITEM_MAX_ENCODED_BYTES,
  SYNC_META_KEY,
  SYNC_TOTAL_MAX_BYTES,
  chunkForSyncStorage,
  chunkUtf8String,
  createSyncEngine,
  sanitizeExportForSync,
  utf8ByteLength,
} from '../syncEngine.ts';

function createMemoryStorage(): StorageAreaLike {
  const data = new Map<string, unknown>();
  return {
    async get(keys) {
      if (keys === undefined || keys === null) {
        return Object.fromEntries(data.entries());
      }
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) {
        if (data.has(k)) out[k] = structuredClone(data.get(k));
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) {
        data.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        data.delete(k);
      }
    },
  };
}

describe('syncEngine', () => {
  const fixedNow = new Date('2026-12-27T10:00:00.000Z');
  let localArea: StorageAreaLike;
  let syncArea: StorageAreaLike;
  let store: ReturnType<typeof createStorageStore>;

  beforeEach(async () => {
    localArea = createMemoryStorage();
    syncArea = createMemoryStorage();
    store = createStorageStore(localArea);
    await store.initializeStorage(fixedNow);
  });

  it('chunks and reassembles multi-byte UTF-8 strings safely without breaking characters', () => {
    const sample = 'FocusLayer 🔒🚀 日本語テスト '.repeat(300);
    const chunks = chunkUtf8String(sample, 1000);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(utf8ByteLength(chunk)).toBeLessThanOrEqual(1000);
    }
    expect(chunks.join('')).toBe(sample);
  });

  it('strips bulky/sensitive data during sanitizeExportForSync', async () => {
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      blockedPageAppearance: {
        mode: 'custom_upload',
        presetId: 'cat-guard',
        customImageDataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        customImageUrl: null,
        customHeadline: 'Focus',
        customMessage: 'Back to work',
        showOnDailyLimit: true,
        showOnFullSiteBlock: true,
      },
      piiMonitor: {
        enabled: true,
        showInlineBanner: true,
        scanUrls: true,
        scanForms: true,
        warnInsecureHttp: true,
        monitoredIdentities: [
          {
            id: 'id-1',
            kind: 'email',
            maskedLabel: 'a***@example.com',
            valueHash: 'a'.repeat(64),
            createdAt: fixedNow.toISOString(),
          },
        ],
        trustedDomains: [],
      },
    });
    const exported = await store.exportConfig({
      includeAnalytics: true,
      now: fixedNow,
    });
    const sanitized = sanitizeExportForSync(exported);
    expect(sanitized.data.settings.blockedPageAppearance?.customImageDataUrl).toBeNull();
    expect(sanitized.data.settings.blockedPageAppearance?.mode).toBe('preset');
    expect(sanitized.data.settings.piiMonitor?.monitoredIdentities).toEqual([]);
    expect(sanitized.data.analytics).toBeUndefined();
    expect(sanitized.data.threatLog).toBeUndefined();
    expect(sanitized.data.settings.syncConfig).toBeUndefined();
  });

  it('round-trips push -> pull across devices, preserves local PIN, and cleans up stale chunks on shrink', async () => {
    const onAppliedRemote = vi.fn(async () => {});
    const deviceA = createSyncEngine({
      store,
      syncArea,
      now: () => fixedNow,
    });

    await store.saveBlocklist([
      {
        id: 'b-sync-1',
        domain: 'news.ycombinator.com',
        matchSubdomains: true,
        redirectUrl: null,
        enabled: true,
        createdAt: fixedNow.toISOString(),
      },
    ]);
    await store.saveKeywords(
      Array.from({ length: 40 }, (_, i) => ({
        id: `kw-${i}`,
        pattern: `spoiler-keyword-${i}-${'x'.repeat(200)}`,
        isRegex: false,
        platforms: ['ALL'] as ['ALL'],
        enabled: true,
        createdAt: fixedNow.toISOString(),
      })),
    );
    const pushBig = await deviceA.pushNow(fixedNow);
    expect(pushBig.ok).toBe(true);
    if (!pushBig.ok) return;
    expect(pushBig.chunkCount).toBeGreaterThan(1);

    // Shrink payload and verify trailing stale chunks are deleted
    await store.saveKeywords([]);
    const pushSmall = await deviceA.pushNow(
      new Date(fixedNow.getTime() + 1000),
    );
    expect(pushSmall.ok).toBe(true);
    if (!pushSmall.ok) return;
    expect(pushSmall.chunkCount).toBeLessThan(pushBig.chunkCount);
    const rawAllAfterShrink = await syncArea.get(null);
    const remainingChunkKeys = Object.keys(rawAllAfterShrink).filter((k) =>
      k.startsWith(SYNC_CHUNK_PREFIX),
    );
    expect(remainingChunkKeys).toHaveLength(pushSmall.chunkCount);

    // Pull onto a fresh device B that already has its own Friction PIN
    const localB = createMemoryStorage();
    const storeB = createStorageStore(localB);
    await storeB.initializeStorage(fixedNow);
    const pinHashB = await sha256Hex('9876');
    await storeB.saveSettings({
      ...(await storeB.getSettings()),
      frictionLock: {
        pinHash: pinHashB,
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    const deviceB = createSyncEngine({
      store: storeB,
      syncArea,
      now: () => new Date(fixedNow.getTime() + 2000),
      onAppliedRemote,
    });
    const pullRes = await deviceB.pullNow();
    expect(pullRes.ok).toBe(true);
    expect(onAppliedRemote).toHaveBeenCalledTimes(1);
    expect((await storeB.getBlocklist()).map((b) => b.domain)).toEqual([
      'news.ycombinator.com',
    ]);
    expect((await storeB.getSettings()).frictionLock.pinHash).toBe(pinHashB);
  });

  it('rejects oversized payloads (>92 KB) and corrupted chunk checksums', async () => {
    const engine = createSyncEngine({
      store,
      syncArea,
      now: () => fixedNow,
    });

    await store.saveKeywords(
      Array.from({ length: 120 }, (_, i) => ({
        id: `big-${i}`,
        pattern: `${i}-${'z'.repeat(850)}`,
        isRegex: false,
        platforms: ['ALL'] as ['ALL'],
        enabled: true,
        createdAt: fixedNow.toISOString(),
      })),
    );
    const tooBig = await engine.pushNow(fixedNow);
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) {
      expect(tooBig.message).toContain(
        `${Math.floor(SYNC_TOTAL_MAX_BYTES / 1024)} KB`,
      );
    }

    await store.saveKeywords([]);
    const okPush = await engine.pushNow(fixedNow);
    expect(okPush.ok).toBe(true);

    // Corrupt chunk 0
    await syncArea.set({ [`${SYNC_CHUNK_PREFIX}0`]: '{"corrupted":true}' });
    const badPull = await engine.pullNow(fixedNow);
    expect(badPull.ok).toBe(false);
    if (!badPull.ok) {
      expect(badPull.message).toContain('integrity');
    }
  });

  it('auto-pulls on sync storage changes only when unlocked and autoSync is enabled', async () => {
    const sourceLocal = createMemoryStorage();
    const sourceStore = createStorageStore(sourceLocal);
    await sourceStore.initializeStorage(fixedNow);
    await sourceStore.saveBlocklist([
      {
        id: 'b-auto-1',
        domain: 'autopull.example',
        matchSubdomains: true,
        redirectUrl: null,
        enabled: true,
        createdAt: fixedNow.toISOString(),
      },
    ]);
    const sourceEngine = createSyncEngine({
      store: sourceStore,
      syncArea,
      now: () => fixedNow,
    });
    const pushed = await sourceEngine.pushNow(fixedNow);
    expect(pushed.ok).toBe(true);
    if (!pushed.ok) return;

    // Target with autoSync enabled AND Friction Lock locked -> skips auto-pull
    await store.saveSettings({
      ...(await store.getSettings()),
      syncConfig: {
        enabled: true,
        autoSync: true,
        deviceLabel: 'Target',
        lastSyncedAt: null,
        lastSyncDirection: null,
      },
      frictionLock: {
        pinHash: await sha256Hex('1234'),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: null,
      },
    });
    const targetEngine = createSyncEngine({
      store,
      syncArea,
      now: () => fixedNow,
    });
    expect(
      await targetEngine.handleSyncStorageChanged(
        { [SYNC_META_KEY]: { newValue: pushed.meta } },
        'sync',
      ),
    ).toBe(false);

    // Unlock target -> auto-pull succeeds
    await store.saveSettings({
      ...(await store.getSettings()),
      frictionLock: {
        pinHash: await sha256Hex('1234'),
        cooldownSeconds: 0,
        phraseLockEnabled: false,
        unlockedUntil: fixedNow.getTime() + 60_000,
      },
    });
    expect(
      await targetEngine.handleSyncStorageChanged(
        { [SYNC_META_KEY]: { newValue: pushed.meta } },
        'sync',
      ),
    ).toBe(true);
    expect((await store.getBlocklist()).map((b) => b.domain)).toEqual([
      'autopull.example',
    ]);
  });

  it('bounds JSON-encoded chunk byte size for quote/backslash-heavy payloads', () => {
    const sample = '{"k":"\\\\\\"\\\\\\"'.repeat(1_200);
    const chunks = chunkForSyncStorage(sample, SYNC_ITEM_MAX_ENCODED_BYTES);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(utf8ByteLength(JSON.stringify(chunk))).toBeLessThanOrEqual(
        SYNC_ITEM_MAX_ENCODED_BYTES,
      );
    }
    expect(chunks.join('')).toBe(sample);
  });

  it('skips auto-push on fl:limits ticks and unchanged timestamps, and ignores persisted checksum across SW restart', async () => {
    const setSpy = vi.spyOn(syncArea, 'set');
    const engine1 = createSyncEngine({
      store,
      syncArea,
      now: () => fixedNow,
    });
    const firstPush = await engine1.pushNow(fixedNow);
    expect(firstPush.ok).toBe(true);
    if (!firstPush.ok) return;
    expect(setSpy).toHaveBeenCalledTimes(1);

    // fl:limits usage tick does not change portable sync content
    await store.incrementSiteUsage('youtube', 15, fixedNow);
    const skippedUsage = await engine1.pushNow(
      new Date(fixedNow.getTime() + 5_000),
      { skipIfUnchanged: true },
    );
    expect(skippedUsage.ok).toBe(true);
    expect(setSpy).toHaveBeenCalledTimes(1);

    // Real portable change triggers a new sync write
    await store.saveBlocklist([
      {
        id: 'b-change-1',
        domain: 'changed.example',
        matchSubdomains: true,
        redirectUrl: null,
        enabled: true,
        createdAt: fixedNow.toISOString(),
      },
    ]);
    const secondPush = await engine1.pushNow(
      new Date(fixedNow.getTime() + 10_000),
      { skipIfUnchanged: true },
    );
    expect(secondPush.ok).toBe(true);
    if (!secondPush.ok) return;
    expect(setSpy).toHaveBeenCalledTimes(2);

    // Fresh engine instance simulating MV3 service worker restart reads persisted lastSyncedChecksum
    await store.saveSettings({
      ...(await store.getSettings()),
      syncConfig: {
        ...(await store.getSettings()).syncConfig!,
        enabled: true,
        autoSync: true,
      },
    });
    const restartedEngine = createSyncEngine({
      store,
      syncArea,
      now: () => new Date(fixedNow.getTime() + 15_000),
    });
    expect(
      await restartedEngine.handleSyncStorageChanged(
        { [SYNC_META_KEY]: { newValue: secondPush.meta } },
        'sync',
      ),
    ).toBe(false);
    setSpy.mockRestore();
  });
});
