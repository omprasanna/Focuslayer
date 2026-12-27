import { beforeEach, describe, expect, it } from 'vitest';
import { createStorageStore, type StorageAreaLike } from '../../storage/store.ts';
import { createPiiMonitor } from '../piiMonitor.ts';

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
        if (data.has(k)) out[k] = data.get(k);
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

describe('createPiiMonitor', () => {
  const fixedNow = new Date('2026-12-26T10:00:00.000Z');
  let store: ReturnType<typeof createStorageStore>;

  beforeEach(async () => {
    store = createStorageStore(createMemoryStorage());
    await store.initializeStorage(fixedNow);
  });

  it('records redacted URL PII leak events and deduplicates repeated requests', async () => {
    const monitor = createPiiMonitor({ store, now: () => fixedNow });
    await monitor.refreshConfig();

    monitor.handleBeforeRequest({
      tabId: 1,
      type: 'main_frame',
      url: 'https://example.com/auth?password=MySecretPassword!&email=alice@example.com',
    });
    monitor.handleBeforeRequest({
      tabId: 1,
      type: 'main_frame',
      url: 'https://example.com/auth?password=MySecretPassword!&email=alice@example.com',
    });

    await new Promise((r) => setTimeout(r, 25));

    const log = await store.getPiiLeakLog();
    expect(log.events).toHaveLength(2);
    expect(log.events.map((e) => e.redactedPreview).sort()).toEqual([
      'email=a***@example.com',
      'password=***',
    ]);
    expect(log.events.every((e) => e.domain === 'example.com')).toBe(true);
    expect(log.events.every((e) => e.leakType === 'url_pii')).toBe(true);
    expect(JSON.stringify(log)).not.toContain('MySecretPassword!');
  });

  it('skips trusted domains and respects disabled scanUrls setting', async () => {
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      piiMonitor: {
        enabled: true,
        showInlineBanner: true,
        scanUrls: true,
        scanForms: true,
        warnInsecureHttp: true,
        monitoredIdentities: [],
        trustedDomains: ['trusted.example'],
      },
    });
    const monitor = createPiiMonitor({ store, now: () => fixedNow });
    await monitor.refreshConfig();

    monitor.handleBeforeRequest({
      tabId: 2,
      type: 'main_frame',
      url: 'https://sub.trusted.example/auth?password=secret',
    });
    await new Promise((r) => setTimeout(r, 25));
    expect((await store.getPiiLeakLog()).events).toHaveLength(0);

    const updated = await store.getSettings();
    await store.saveSettings({
      ...updated,
      piiMonitor: { ...updated.piiMonitor!, scanUrls: false },
    });
    await monitor.refreshConfig();

    monitor.handleBeforeRequest({
      tabId: 3,
      type: 'main_frame',
      url: 'https://other.example/auth?password=secret',
    });
    await new Promise((r) => setTimeout(r, 25));
    expect((await store.getPiiLeakLog()).events).toHaveLength(0);
  });
});
