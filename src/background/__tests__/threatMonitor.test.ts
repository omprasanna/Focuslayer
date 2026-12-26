import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStorageStore } from '../../storage/store.ts';
import { createThreatMonitor } from '../threatMonitor.ts';

describe('threatMonitor', () => {
  let store: ReturnType<typeof createStorageStore>;
  let clockMs: number;

  beforeEach(async () => {
    fakeBrowser.reset();
    clockMs = Date.parse('2026-12-25T12:00:00.000Z');
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date(clockMs));
  });

  it('detects navigation and cryptominer subresource threats, deduplicates repeats, and flushes to storage', async () => {
    const monitor = createThreatMonitor({
      store,
      now: () => new Date(clockMs),
      flushDelayMs: 60_000,
    });
    await monitor.refreshConfig();

    // Main-frame navigation to phishing test host
    monitor.handleBeforeRequest({
      tabId: 1,
      url: 'https://phishing.focuslayer.test/login?session=secret',
      type: 'main_frame',
    });
    // Duplicate within 3s window is ignored
    clockMs += 1000;
    monitor.handleBeforeRequest({
      tabId: 1,
      url: 'https://phishing.focuslayer.test/login?session=secret',
      type: 'main_frame',
    });

    // Subresource cryptominer on tab 2 -> marked blocked
    monitor.handleBeforeRequest({
      tabId: 2,
      url: 'https://coinhive.com/lib/coinhive.min.js',
      type: 'script',
      documentUrl: 'https://stream.example.com/watch',
    });

    const snap1 = monitor.getTabSnapshot(1);
    expect(snap1?.blockedCount).toBe(1);
    expect(snap1?.recentThreats[0]?.sanitizedUrl).toBe(
      'https://phishing.focuslayer.test/login',
    );

    // Redirecting to chrome-extension://.../blocked.html must NOT wipe snapshot
    monitor.handleBeforeRequest({
      tabId: 1,
      url: 'chrome-extension://focuslayer/blocked.html?reason=threat',
      type: 'main_frame',
    });
    expect(monitor.getTabSnapshot(1)?.blockedCount).toBe(1);

    const snap2 = monitor.getTabSnapshot(2);
    expect(snap2?.blockedCount).toBe(1);
    expect(snap2?.recentThreats[0]?.category).toBe('cryptominer');
    expect(snap2?.recentThreats[0]?.action).toBe('blocked');

    await monitor.flush(new Date(clockMs));
    const log = await store.getThreatLog();
    expect(log.events).toHaveLength(2);
    expect(log.events[0]?.domain).toBe('coinhive.com');
    expect(log.events[1]?.domain).toBe('phishing.focuslayer.test');

    monitor.handleTabRemoved(2);
    expect(monitor.getTabSnapshot(2)).toBeNull();
  });

  it('logs browser-native SmartScreen/Safe Browsing interstitial blocks immediately into fl:threat_log', async () => {
    const monitor = createThreatMonitor({
      store,
      now: () => new Date(clockMs),
      flushDelayMs: 60_000,
    });
    await monitor.refreshConfig();

    monitor.handleTabTitleUpdated(
      9,
      'Reported Unsafe Site: Navigation Blocked',
      'https://demo.smartscreen.msft.net/phishingdemo.html',
    );
    // Allow immediate flush microtask queue to settle
    await new Promise((r) => setTimeout(r, 20));

    expect(monitor.getTabSnapshot(9)?.blockedCount).toBe(1);
    const log = await store.getThreatLog();
    expect(log.events).toHaveLength(1);
    expect(log.events[0]).toMatchObject({
      domain: 'demo.smartscreen.msft.net',
      category: 'phishing',
      rule: 'browser_interstitial',
      action: 'blocked',
    });

    // Deduplicates across catalog_url and browser_interstitial on same tab navigation
    monitor.handleBeforeRequest({
      tabId: 10,
      url: 'https://demo.smartscreen.msft.net/phishingdemo.html',
      type: 'main_frame',
    });
    monitor.handleTabTitleUpdated(
      10,
      'Reported Unsafe Site: Navigation Blocked',
      'https://demo.smartscreen.msft.net/phishingdemo.html',
    );
    await new Promise((r) => setTimeout(r, 20));
    expect((await store.getThreatLog()).events).toHaveLength(2);

    // Respects enabled Domain Exceptions when allowExceptions is true
    await store.saveDomainExceptions([
      {
        id: 'ex-smart',
        domain: 'demo.smartscreen.msft.net',
        matchSubdomains: true,
        enabled: true,
        createdAt: new Date(clockMs).toISOString(),
      },
    ]);
    await monitor.refreshConfig();
    monitor.handleTabTitleUpdated(
      11,
      'Reported Unsafe Site: Navigation Blocked',
      'https://demo.smartscreen.msft.net/phishingdemo.html',
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(monitor.getTabSnapshot(11)).toBeNull();
    expect((await store.getThreatLog()).events).toHaveLength(2);
  });

  it('respects allowExceptions when a domain exception is enabled and blocks when strict mode disables exceptions', async () => {
    await store.saveDomainExceptions([
      {
        id: 'ex-1',
        domain: 'phishing.focuslayer.test',
        matchSubdomains: true,
        enabled: true,
        createdAt: new Date(clockMs).toISOString(),
      },
    ]);

    const monitor = createThreatMonitor({
      store,
      now: () => new Date(clockMs),
      flushDelayMs: 60_000,
    });
    await monitor.refreshConfig();

    monitor.handleBeforeRequest({
      tabId: 3,
      url: 'https://phishing.focuslayer.test/',
      type: 'main_frame',
    });
    expect(monitor.getTabSnapshot(3)?.blockedCount).toBe(0);

    // Disable allowExceptions -> now blocked again
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      threatProtection: {
        ...settings.threatProtection!,
        allowExceptions: false,
      },
    });
    await monitor.refreshConfig();

    monitor.handleBeforeRequest({
      tabId: 3,
      url: 'https://phishing.focuslayer.test/',
      type: 'main_frame',
    });
    expect(monitor.getTabSnapshot(3)?.blockedCount).toBe(1);
  });
});
