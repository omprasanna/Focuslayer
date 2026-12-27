import { browser } from 'wxt/browser';
import { createDefaultSyncConfig } from '../storage/defaults.ts';
import type { StorageAreaLike, StorageStore } from '../storage/store.ts';
import {
  SyncRemoteMetaSchema,
  type FocusLayerExportV1,
  type SyncRemoteMeta,
  type SyncStatusSnapshot,
} from '../types/index.ts';
import { sha256Hex } from '../utils/crypto.ts';
import { createSerialQueue } from '../utils/serialQueue.ts';

export const SYNC_META_KEY = 'fl:sync:meta';
export const SYNC_CHUNK_PREFIX = 'fl:sync:c';
export const SYNC_CHUNK_MAX_BYTES = 6_500;
export const SYNC_ITEM_MAX_ENCODED_BYTES = 7_500;
export const SYNC_TOTAL_MAX_BYTES = 92_000;
const SYNC_META_OVERHEAD_BYTES = 512;
const INTERNAL_WRITE_SUPPRESSION_MS = 1_500;

export const PORTABLE_LOCAL_SYNC_KEYS: ReadonlySet<string> = new Set([
  'fl:settings',
  'fl:profiles',
  'fl:schedules',
  'fl:limits',
  'fl:keywords',
  'fl:whitelist',
  'fl:zapped',
  'fl:blocklist',
  'fl:domain_exceptions',
]);

const textEncoder = new TextEncoder();

export function utf8ByteLength(input: string): number {
  return textEncoder.encode(input).byteLength;
}

/**
 * Splits a string into chunks whose UTF-8 byte length never exceeds
 * `maxChunkBytes`, iterating by Unicode code point so surrogate pairs are never
 * torn apart.
 */
export function chunkUtf8String(
  input: string,
  maxChunkBytes: number = SYNC_CHUNK_MAX_BYTES,
): string[] {
  if (!input) return [''];
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of input) {
    const chBytes = textEncoder.encode(ch).byteLength;
    if (currentBytes + chBytes > maxChunkBytes && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * Splits a string into chunks whose JSON-encoded UTF-8 byte length (matching
 * Chrome/Edge's `QUOTA_BYTES_PER_ITEM` accounting for escaped quotes and
 * backslashes) never exceeds `maxEncodedBytes`.
 */
function jsonEncodedCodePointBytes(ch: string): number {
  const code = ch.charCodeAt(0);
  if (ch.length === 1 && code < 0x80) {
    if (
      code === 0x22 || // "
      code === 0x5c || // \
      code === 0x08 || // \b
      code === 0x0c || // \f
      code === 0x0a || // \n
      code === 0x0d || // \r
      code === 0x09 // \t
    ) {
      return 2;
    }
    if (code < 0x20) {
      return 6; // \u00xx
    }
    return 1;
  }
  return utf8ByteLength(JSON.stringify(ch)) - 2;
}

export function chunkForSyncStorage(
  input: string,
  maxEncodedBytes: number = SYNC_ITEM_MAX_ENCODED_BYTES,
): string[] {
  if (!input) return [''];
  const chunks: string[] = [];
  let current = '';
  // Start with 2 bytes for enclosing JSON quotes.
  let encodedBytes = 2;

  for (const ch of input) {
    const chEncodedBytes = jsonEncodedCodePointBytes(ch);
    if (encodedBytes + chEncodedBytes > maxEncodedBytes && current.length > 0) {
      chunks.push(current);
      current = ch;
      encodedBytes = 2 + chEncodedBytes;
    } else {
      current += ch;
      encodedBytes += chEncodedBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function measureEncodedChunksTotalBytes(chunks: readonly string[]): number {
  let total = SYNC_META_OVERHEAD_BYTES;
  chunks.forEach((chunk, index) => {
    total +=
      utf8ByteLength(`${SYNC_CHUNK_PREFIX}${index}`) +
      utf8ByteLength(JSON.stringify(chunk));
  });
  return total;
}

/**
 * Computes a deterministic SHA-256 hash of portable sync content while
 * ignoring volatile timestamps (`exportedAt`, `settings.updatedAt`) so
 * internal metadata updates and `fl:limits` usage ticks do not trigger loops.
 */
export async function computeCanonicalSyncHash(
  sanitized: FocusLayerExportV1,
): Promise<string> {
  const canonical: FocusLayerExportV1 = {
    ...sanitized,
    exportedAt: '',
    data: {
      ...sanitized.data,
      settings: {
        ...sanitized.data.settings,
        updatedAt: '',
      },
    },
  };
  return sha256Hex(JSON.stringify(canonical));
}

/**
 * Strips bulky or device-sensitive data before uploading to `browser.storage.sync`.
 */
export function sanitizeExportForSync(
  exported: FocusLayerExportV1,
): FocusLayerExportV1 {
  const {
    analytics: _a,
    webUsage: _w,
    trackerLog: _tr,
    threatLog: _th,
    emailAlertLog: _em,
    piiLeakLog: _pi,
    tamperLog: _ta,
    ...portableData
  } = exported.data;

  const { syncConfig: _sc, ...portableSettings } = portableData.settings;
  const appearance = portableSettings.blockedPageAppearance;
  const nextAppearance = appearance
    ? {
        ...appearance,
        customImageDataUrl: null,
        mode:
          appearance.mode === 'custom_upload' ? 'preset' : appearance.mode,
      }
    : undefined;

  const nextPiiMonitor = portableSettings.piiMonitor
    ? {
        ...portableSettings.piiMonitor,
        monitoredIdentities: [],
      }
    : undefined;

  return {
    ...exported,
    data: {
      ...portableData,
      settings: {
        ...portableSettings,
        ...(nextAppearance ? { blockedPageAppearance: nextAppearance } : {}),
        ...(nextPiiMonitor ? { piiMonitor: nextPiiMonitor } : {}),
      },
    },
  };
}

export interface SyncEngineOptions {
  store: StorageStore;
  syncArea?: StorageAreaLike | null;
  now?: () => Date;
  debounceMs?: number;
  onAppliedRemote?: () => Promise<void>;
}

export type SyncPushResult =
  | {
      ok: true;
      meta: SyncRemoteMeta;
      bytesUsed: number;
      chunkCount: number;
    }
  | { ok: false; message: string };

export type SyncPullResult =
  | { ok: true; meta: SyncRemoteMeta; importedAt: string }
  | { ok: false; message: string };

function isSettingsFrictionLocked(
  settings: Awaited<ReturnType<StorageStore['getSettings']>>,
  nowMs: number,
): boolean {
  const { pinHash, cooldownSeconds, phraseLockEnabled, unlockedUntil } =
    settings.frictionLock;
  const hasLock =
    pinHash !== null || cooldownSeconds > 0 || phraseLockEnabled;
  if (!hasLock) return false;
  return unlockedUntil === null || unlockedUntil <= nowMs;
}

/**
 * Free, zero-server cross-device synchronization engine built on native
 * `browser.storage.sync` with UTF-8 chunking, SHA-256 integrity checks, quota
 * protection, and Friction-Lock-safe auto-pull.
 */
export function createSyncEngine(options: SyncEngineOptions) {
  const { store, onAppliedRemote } = options;
  const now = options.now ?? (() => new Date());
  const debounceMs = options.debounceMs ?? 5_000;
  const syncArea: StorageAreaLike | null =
    options.syncArea !== undefined
      ? options.syncArea
      : ((browser.storage as unknown as { sync?: StorageAreaLike }).sync ??
        null);

  const enqueueSync = createSerialQueue();
  let lastKnownChecksum: string | null = null;
  let lastCanonicalContentHash: string | null = null;
  let internalWriteDepth = 0;
  let suppressLocalUntil = 0;
  let pushTimer: ReturnType<typeof setTimeout> | null = null;

  function isInternalWrite(): boolean {
    return internalWriteDepth > 0 || now().getTime() < suppressLocalUntil;
  }

  async function withInternalWrite<T>(fn: () => Promise<T>): Promise<T> {
    internalWriteDepth += 1;
    try {
      return await fn();
    } finally {
      suppressLocalUntil = Math.max(
        suppressLocalUntil,
        now().getTime() + INTERNAL_WRITE_SUPPRESSION_MS,
      );
      internalWriteDepth -= 1;
    }
  }

  async function readRemoteMeta(): Promise<SyncRemoteMeta | null> {
    if (!syncArea) return null;
    try {
      const raw = await syncArea.get(SYNC_META_KEY);
      const parsed = SyncRemoteMetaSchema.safeParse(raw[SYNC_META_KEY]);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async function buildSerializedPayload(nowDate: Date): Promise<{
    sanitized: FocusLayerExportV1;
    serialized: string;
    byteLength: number;
  }> {
    const exported = await store.exportConfig({
      includeAnalytics: false,
      now: nowDate,
    });
    const sanitized = sanitizeExportForSync(exported);
    const serialized = JSON.stringify(sanitized);
    const byteLength = utf8ByteLength(serialized);
    return { sanitized, serialized, byteLength };
  }

  async function getStatus(): Promise<SyncStatusSnapshot> {
    const currentNow = now();
    const [settings, payload, remoteMeta] = await Promise.all([
      store.getSettings(),
      buildSerializedPayload(currentNow),
      readRemoteMeta(),
    ]);
    const syncConfig = settings.syncConfig ?? createDefaultSyncConfig();
    const effectiveKnownChecksum =
      lastKnownChecksum ?? syncConfig.lastSyncedChecksum ?? null;
    const remoteMs = remoteMeta ? Date.parse(remoteMeta.updatedAt) : 0;
    const localMs = syncConfig.lastSyncedAt
      ? Date.parse(syncConfig.lastSyncedAt)
      : 0;
    const hasRemoteNewer = Boolean(
      remoteMeta &&
        remoteMeta.checksum !== effectiveKnownChecksum &&
        remoteMs > localMs,
    );
    const encodedChunks = chunkForSyncStorage(
      payload.serialized,
      SYNC_ITEM_MAX_ENCODED_BYTES,
    );
    const encodedTotalBytes = measureEncodedChunksTotalBytes(encodedChunks);

    return {
      available: syncArea !== null,
      enabled: syncConfig.enabled,
      autoSync: syncConfig.autoSync,
      deviceLabel: syncConfig.deviceLabel,
      lastSyncedAt: syncConfig.lastSyncedAt,
      lastSyncDirection: syncConfig.lastSyncDirection,
      localBytesEstimate: Math.max(payload.byteLength, encodedTotalBytes),
      quotaBytes: SYNC_TOTAL_MAX_BYTES,
      remoteMeta,
      hasRemoteNewer,
    };
  }

  async function pushNowImpl(
    nowDate: Date = now(),
    opts?: { skipIfUnchanged?: boolean },
  ): Promise<SyncPushResult> {
    if (!syncArea) {
      return {
        ok: false,
        message: 'Browser sync storage is unavailable in this environment.',
      };
    }

    const settings = await store.getSettings();
    const syncConfig = settings.syncConfig ?? createDefaultSyncConfig();
    const { sanitized, serialized, byteLength } =
      await buildSerializedPayload(nowDate);
    const canonicalHash = await computeCanonicalSyncHash(sanitized);
    const prevMeta = await readRemoteMeta();
    const knownContentHash =
      lastCanonicalContentHash ?? syncConfig.lastContentHash ?? null;

    if (
      opts?.skipIfUnchanged &&
      prevMeta &&
      knownContentHash !== null &&
      canonicalHash === knownContentHash
    ) {
      return {
        ok: true,
        meta: prevMeta,
        bytesUsed: prevMeta.byteLength,
        chunkCount: prevMeta.chunkCount,
      };
    }

    const chunks = chunkForSyncStorage(serialized, SYNC_ITEM_MAX_ENCODED_BYTES);
    const encodedTotalBytes = measureEncodedChunksTotalBytes(chunks);

    if (
      byteLength > SYNC_TOTAL_MAX_BYTES ||
      encodedTotalBytes > SYNC_TOTAL_MAX_BYTES
    ) {
      const displayBytes = Math.max(byteLength, encodedTotalBytes);
      return {
        ok: false,
        message: `Config is ${Math.ceil(displayBytes / 1024)} KB, exceeding the ${Math.floor(SYNC_TOTAL_MAX_BYTES / 1024)} KB browser sync limit. Remove bulky keywords, zapped selectors, or blocklist entries.`,
      };
    }

    const checksum = await sha256Hex(serialized);
    if (chunks.length > 32) {
      return {
        ok: false,
        message: 'Config requires too many sync chunks (max 32).',
      };
    }

    const meta: SyncRemoteMeta = {
      schemaVersion: 1,
      chunkCount: chunks.length,
      byteLength,
      checksum,
      updatedAt: nowDate.toISOString(),
      deviceLabel: syncConfig.deviceLabel,
      profileCount: Object.keys(sanitized.data.profiles).length,
      blocklistCount: sanitized.data.blocklist?.length ?? 0,
      scheduleCount: sanitized.data.schedules.length,
    };

    const itemsToSet: Record<string, unknown> = {
      [SYNC_META_KEY]: meta,
    };
    chunks.forEach((chunk, index) => {
      itemsToSet[`${SYNC_CHUNK_PREFIX}${index}`] = chunk;
    });

    try {
      await syncArea.set(itemsToSet);
      if (prevMeta && prevMeta.chunkCount > chunks.length) {
        const staleKeys: string[] = [];
        for (let i = chunks.length; i < prevMeta.chunkCount; i += 1) {
          staleKeys.push(`${SYNC_CHUNK_PREFIX}${i}`);
        }
        await syncArea.remove(staleKeys);
      }
    } catch (err) {
      return {
        ok: false,
        message: `Failed to write to browser sync storage: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    lastKnownChecksum = checksum;
    lastCanonicalContentHash = canonicalHash;
    await withInternalWrite(async () => {
      const latest = await store.getSettings();
      const latestSync = latest.syncConfig ?? createDefaultSyncConfig();
      await store.saveSettings({
        ...latest,
        syncConfig: {
          ...latestSync,
          lastSyncedAt: meta.updatedAt,
          lastSyncDirection: 'push',
          lastSyncedChecksum: checksum,
          lastContentHash: canonicalHash,
        },
        updatedAt: meta.updatedAt,
      });
    });

    return {
      ok: true,
      meta,
      bytesUsed: byteLength,
      chunkCount: chunks.length,
    };
  }

  async function pullNowImpl(
    nowDate: Date = now(),
    opts?: { runOnAppliedRemote?: boolean },
  ): Promise<SyncPullResult> {
    if (!syncArea) {
      return {
        ok: false,
        message: 'Browser sync storage is unavailable in this environment.',
      };
    }

    const meta = await readRemoteMeta();
    if (!meta) {
      return {
        ok: false,
        message: 'No cloud backup was found in browser sync storage.',
      };
    }

    const chunkKeys: string[] = [];
    for (let i = 0; i < meta.chunkCount; i += 1) {
      chunkKeys.push(`${SYNC_CHUNK_PREFIX}${i}`);
    }

    let rawChunks: Record<string, unknown>;
    try {
      rawChunks = await syncArea.get(chunkKeys);
    } catch (err) {
      return {
        ok: false,
        message: `Failed to read sync chunks: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    let combined = '';
    for (const key of chunkKeys) {
      const part = rawChunks[key];
      if (typeof part !== 'string') {
        return {
          ok: false,
          message: `Sync backup is incomplete (missing chunk "${key}").`,
        };
      }
      combined += part;
    }

    const actualChecksum = await sha256Hex(combined);
    if (actualChecksum.toLowerCase() !== meta.checksum.toLowerCase()) {
      return {
        ok: false,
        message:
          'Sync backup failed SHA-256 integrity verification (data may be corrupted or mid-sync).',
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(combined);
    } catch (err) {
      return {
        ok: false,
        message: `Sync backup contains invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    let importRes: Awaited<ReturnType<StorageStore['importConfig']>>;
    await withInternalWrite(async () => {
      importRes = await store.importConfig(parsed, nowDate);
    });
    if (!importRes!.ok) {
      return { ok: false, message: importRes!.message };
    }

    const pulledPayload = await buildSerializedPayload(nowDate);
    const pulledCanonicalHash = await computeCanonicalSyncHash(
      pulledPayload.sanitized,
    );
    lastKnownChecksum = meta.checksum;
    lastCanonicalContentHash = pulledCanonicalHash;
    await withInternalWrite(async () => {
      const latest = await store.getSettings();
      const latestSync = latest.syncConfig ?? createDefaultSyncConfig();
      await store.saveSettings({
        ...latest,
        syncConfig: {
          ...latestSync,
          lastSyncedAt: nowDate.toISOString(),
          lastSyncDirection: 'pull',
          lastSyncedChecksum: meta.checksum,
          lastContentHash: pulledCanonicalHash,
        },
        updatedAt: nowDate.toISOString(),
      });
    });

    if (opts?.runOnAppliedRemote !== false) {
      await onAppliedRemote?.();
    }

    return {
      ok: true,
      meta,
      importedAt: importRes!.data.importedAt,
    };
  }

  async function clearRemoteImpl(): Promise<void> {
    if (!syncArea) return;
    const all = await syncArea.get(null);
    const keysToRemove = Object.keys(all).filter(
      (k) => k === SYNC_META_KEY || k.startsWith(SYNC_CHUNK_PREFIX),
    );
    if (keysToRemove.length > 0) {
      await syncArea.remove(keysToRemove);
    }
    lastKnownChecksum = null;
    lastCanonicalContentHash = null;
    await withInternalWrite(async () => {
      const latest = await store.getSettings();
      const latestSync = latest.syncConfig ?? createDefaultSyncConfig();
      await store.saveSettings({
        ...latest,
        syncConfig: {
          ...latestSync,
          lastSyncedChecksum: null,
          lastContentHash: null,
        },
        updatedAt: now().toISOString(),
      });
    });
  }

  const pushNow = enqueueSync(
    (
      nowDate: Date = now(),
      opts?: { skipIfUnchanged?: boolean },
    ): Promise<SyncPushResult> => pushNowImpl(nowDate, opts),
  );

  const pullNow = enqueueSync(
    (
      nowDate: Date = now(),
      opts?: { runOnAppliedRemote?: boolean },
    ): Promise<SyncPullResult> => pullNowImpl(nowDate, opts),
  );

  const clearRemote = enqueueSync((): Promise<void> => clearRemoteImpl());

  function scheduleAutoPush(): void {
    if (isInternalWrite() || !syncArea) return;
    if (pushTimer !== null) {
      clearTimeout(pushTimer);
    }
    pushTimer = setTimeout(() => {
      pushTimer = null;
      void (async () => {
        const settings = await store.getSettings();
        const syncConfig = settings.syncConfig;
        if (!syncConfig?.enabled || !syncConfig.autoSync || settings.isPaused) {
          return;
        }
        await pushNow(now(), { skipIfUnchanged: true });
      })().catch(() => {
        // Ignore transient background auto-sync errors.
      });
    }, debounceMs);
  }

  async function handleSyncStorageChanged(
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ): Promise<boolean> {
    if (areaName !== 'sync' || !(SYNC_META_KEY in changes)) return false;
    const settings = await store.getSettings();
    const syncConfig = settings.syncConfig;
    if (!syncConfig?.enabled || !syncConfig.autoSync || settings.isPaused) {
      return false;
    }
    if (isSettingsFrictionLocked(settings, now().getTime())) {
      return false;
    }
    const parsed = SyncRemoteMetaSchema.safeParse(changes[SYNC_META_KEY]?.newValue);
    if (!parsed.success) return false;
    const effectiveKnownChecksum =
      lastKnownChecksum ?? syncConfig.lastSyncedChecksum ?? null;
    if (parsed.data.checksum === effectiveKnownChecksum) return false;

    const result = await pullNow();
    return result.ok;
  }

  return {
    getStatus,
    pushNow,
    pullNow,
    clearRemote,
    scheduleAutoPush,
    handleSyncStorageChanged,
    isInternalWrite,
  };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;
