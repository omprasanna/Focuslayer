// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { broadcastToRuntime } from '../../messaging/bus.ts';
import { youtubeStubAdapter } from '../../sites/stubAdapter.ts';
import type { SiteAdapter } from '../../sites/types.ts';
import {
  BUILT_IN_PROFILE_IDS,
  createStorageStore,
} from '../../storage/index.ts';
import { createContentEngine } from '../controller.ts';
import { isCollapsedPlaceholder } from '../placeholder.ts';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('contentEngine live toggling integration', () => {
  let store: ReturnType<typeof createStorageStore>;
  let engine: ReturnType<typeof createContentEngine> | null = null;

  beforeEach(async () => {
    fakeBrowser.reset();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    document.documentElement.className = '';
    sessionStorage.clear();
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date('2026-12-20T10:00:00.000Z'));
  });

  afterEach(() => {
    engine?.destroy();
    engine = null;
  });

  it('collapses Shorts shelf & pauses video on STATE_UPDATED, then restores live on storage.onChanged', async () => {
    const app = document.createElement('ytd-app');
    const contents = document.createElement('div');
    contents.id = 'contents';
    const shelf = document.createElement('ytd-reel-shelf-renderer');
    const inner = document.createElement('div');
    const video = document.createElement('video');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    inner.appendChild(video);
    shelf.appendChild(inner);
    contents.appendChild(shelf);
    app.appendChild(contents);
    document.body.appendChild(app);

    const sendAnalyticsBatch = vi.fn(async () => ({ ok: true, data: undefined }));

    engine = createContentEngine({
      adapter: youtubeStubAdapter,
      storageStore: store,
      throttleMs: 10,
      sendAnalyticsBatch,
    });

    await engine.start();
    await wait(50);

    // Safe Defaults on fresh install -> Shorts visible
    expect(
      document.documentElement.hasAttribute('data-fl-youtube-hide-shorts-home'),
    ).toBe(false);
    expect(isCollapsedPlaceholder(shelf)).toBe(false);

    // Enable User Mode via runtime STATE_UPDATED broadcast
    await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    const activeState = await store.getEffectiveState();
    await broadcastToRuntime('STATE_UPDATED', { effectiveState: activeState });

    await vi.waitFor(
      () => {
        expect(
          document.documentElement.hasAttribute(
            'data-fl-youtube-hide-shorts-home',
          ),
        ).toBe(true);
        expect(isCollapsedPlaceholder(shelf)).toBe(true);
        expect(pauseSpy).toHaveBeenCalled();
        expect(video.muted).toBe(true);
      },
      { timeout: 1000, interval: 15 },
    );

    // Toggle back to Safe Defaults via storage write (fires storage.onChanged)
    await store.activateProfile(BUILT_IN_PROFILE_IDS.DEFAULT);

    await vi.waitFor(
      () => {
        expect(
          document.documentElement.hasAttribute(
            'data-fl-youtube-hide-shorts-home',
          ),
        ).toBe(false);
        expect(isCollapsedPlaceholder(shelf)).toBe(false);
        expect(video.muted).toBe(false);
      },
      { timeout: 1000, interval: 15 },
    );

    // Flushing on destroy sends buffered hidden-Shorts analytics
    engine.destroy();
    engine = null;
    await vi.waitFor(
      () => {
        expect(sendAnalyticsBatch).toHaveBeenCalledWith([
          { platform: 'youtube', contentType: 'shorts', count: 1 },
        ]);
      },
      { timeout: 1000, interval: 15 },
    );
  });

  it('silences non-placeholder media targets, counts once, and releases when toggled OFF', async () => {
    const adapter: SiteAdapter = {
      platform: 'youtube',
      hostnames: ['youtube.com'],
      containerSelectors: ['#feed'],
      staticCss: '',
      blockedRoutes: [],
      domTargets: [
        {
          ruleKey: 'hide_shorts_home',
          selector: '.shorts-card',
          usePlaceholder: false,
          contentType: 'shorts',
          containsMedia: true,
        },
      ],
    };

    const feed = document.createElement('div');
    feed.id = 'feed';
    const card = document.createElement('div');
    card.className = 'shorts-card';
    const video = document.createElement('video');
    video.muted = false;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    card.appendChild(video);
    feed.appendChild(card);
    document.body.appendChild(feed);

    const sendAnalyticsBatch = vi.fn(async () => ({ ok: true, data: undefined }));
    engine = createContentEngine({
      adapter,
      storageStore: store,
      throttleMs: 10,
      sendAnalyticsBatch,
    });
    await engine.start();

    await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    const activeState = await store.getEffectiveState();
    engine.applyState(activeState);

    await vi.waitFor(
      () => {
        expect(video.muted).toBe(true);
        expect(video.dataset.flMediaGuarded).toBe('true');
      },
      { timeout: 1000, interval: 15 },
    );

    // Triggering another full scan must not double-count the card
    engine.applyState(activeState);
    await wait(80);

    // Toggle OFF releases the guarded media
    await store.activateProfile(BUILT_IN_PROFILE_IDS.DEFAULT);
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    expect(video.muted).toBe(false);
    expect(video.dataset.flMediaGuarded).toBeUndefined();

    engine.destroy();
    engine = null;
    await vi.waitFor(
      () => {
        expect(sendAnalyticsBatch).toHaveBeenCalledWith([
          { platform: 'youtube', contentType: 'shorts', count: 1 },
        ]);
      },
      { timeout: 1000, interval: 15 },
    );
  });

  it('ignores fl:limits storage ticks and prevents stale initial state from overwriting newer broadcasts', async () => {
    const getEffectiveSpy = vi.spyOn(store, 'getEffectiveState');
    let resolveInitial:
      | ((value: Awaited<ReturnType<typeof store.getEffectiveState>>) => void)
      | undefined;
    const staleState = await store.getEffectiveState();
    getEffectiveSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInitial = resolve;
        }),
    );

    engine = createContentEngine({
      adapter: youtubeStubAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    const startPromise = engine.start();
    await vi.waitFor(() => expect(resolveInitial).toBeDefined());

    // Broadcast newer User Mode state while initial Safe Defaults fetch is still pending
    await store.activateProfile(BUILT_IN_PROFILE_IDS.USER_MODE);
    const newerState = await store.getEffectiveState();
    await broadcastToRuntime('STATE_UPDATED', { effectiveState: newerState });

    // Resolve stale initial fetch afterwards -> must NOT overwrite User Mode
    resolveInitial!(staleState);
    await startPromise;
    await wait(20);

    expect(engine.getState()?.effectiveProfileId).toBe(
      BUILT_IN_PROFILE_IDS.USER_MODE,
    );

    // fl:limits tick must NOT trigger store.getEffectiveState()
    const callsBeforeLimitTick = getEffectiveSpy.mock.calls.length;
    await store.incrementSiteUsage('youtube', 60);
    await wait(40);
    expect(getEffectiveSpy.mock.calls.length).toBe(callsBeforeLimitTick);

    // fl:web_usage tick must NOT trigger store.getEffectiveState()
    await store.recordDomainUsage('github.com', 60, true);
    await wait(40);
    expect(getEffectiveSpy.mock.calls.length).toBe(callsBeforeLimitTick);

    // fl:tracker_log flush must NOT trigger store.getEffectiveState()
    await store.recordTrackerEventsBatch([
      {
        siteDomain: 'news.example.com',
        totalDetections: 1,
        blockedDetections: 0,
        trackingParamsDetected: 0,
        byCategory: {
          advertising: 1,
          analytics: 0,
          social: 0,
          session_replay: 0,
          fingerprinting: 0,
        },
        trackerDomains: ['doubleclick.net'],
      },
    ]);
    await wait(40);
    expect(getEffectiveSpy.mock.calls.length).toBe(callsBeforeLimitTick);

    await store.recordThreatEventsBatch([
      {
        id: 'thr-ignore-1',
        timestamp: '2026-12-20T12:00:00.000Z',
        dateKey: '2026-12-20',
        domain: 'phishing.focuslayer.test',
        sanitizedUrl: 'https://phishing.focuslayer.test/login',
        category: 'phishing',
        severity: 'high',
        rule: 'catalog_domain',
        label: 'Known phishing domain',
        source: 'navigation',
        action: 'blocked',
      },
    ]);
    await wait(40);
    expect(getEffectiveSpy.mock.calls.length).toBe(callsBeforeLimitTick);

    await store.recordEmailAlert({
      id: 'em-ignore-1',
      fingerprint: 'em-ignore01',
      timestamp: '2026-12-20T12:00:00.000Z',
      dateKey: '2026-12-20',
      provider: 'gmail',
      senderDomain: 'phish.example',
      senderMasked: 'a***@phish.example',
      subjectPreview: 'Verify your account',
      riskLevel: 'high',
      score: 75,
      reasons: ['Brand impersonation'],
      suspiciousLinkCount: 1,
      dangerousAttachmentCount: 0,
    });
    await wait(40);
    expect(getEffectiveSpy.mock.calls.length).toBe(callsBeforeLimitTick);

    await store.recordPiiLeak({
      id: 'pii-ignore-1',
      fingerprint: 'pii_ignore01',
      timestamp: '2026-12-20T12:00:00.000Z',
      dateKey: '2026-12-20',
      domain: 'checkout.example',
      leakType: 'credit_card',
      severity: 'high',
      source: 'clipboard_paste',
      label: 'Payment card number detected',
      redactedPreview: '****-****-****-4242',
    });
    await wait(40);
    expect(getEffectiveSpy.mock.calls.length).toBe(callsBeforeLimitTick);
  });

  it('releases muted zapped media and avoids whitelist re-apply loops during Master Pause', async () => {
    window.history.replaceState({}, '', '/@veritasium');
    const zapTarget = document.createElement('div');
    zapTarget.id = 'zapped-promo';
    const video = document.createElement('video');
    video.muted = false;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    zapTarget.appendChild(video);
    document.body.appendChild(zapTarget);

    await store.addZappedElement({
      platform: 'youtube',
      hostname: window.location.hostname,
      cssSelector: '#zapped-promo',
      label: 'Zapped promo',
    });
    await store.saveWhitelist([
      {
        id: 'wl-veritasium',
        platform: 'youtube',
        identifier: '@veritasium',
        label: '@veritasium',
        exemptRules: ['*'],
        createdAt: '2026-12-20T10:00:00.000Z',
      },
    ]);

    const onStateApplied = vi.fn();
    const adapter: SiteAdapter = {
      ...youtubeStubAdapter,
      onStateApplied,
    };

    engine = createContentEngine({
      adapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();
    await vi.waitFor(
      () => {
        expect(video.muted).toBe(true);
      },
      { timeout: 1000, interval: 15 },
    );

    // Pause FocusLayer -> zapped media must be unmuted & mutations must not re-apply state
    await store.setPaused(true);
    engine.applyState(await store.getEffectiveState());
    await wait(30);

    expect(video.muted).toBe(false);
    const appliedAfterPause = onStateApplied.mock.calls.length;

    const mutationNode = document.createElement('div');
    document.body.appendChild(mutationNode);
    await wait(50);

    expect(onStateApplied.mock.calls.length).toBe(appliedAfterPause);
  });
});
