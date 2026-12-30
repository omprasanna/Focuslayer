// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.youtube.com/" }
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStorageStore } from '../../storage/store.ts';
import type { ZappedElement } from '../../types/index.ts';
import { createMediaGuard } from '../mediaGuard.ts';
import {
  ZAPPED_STYLES_ID,
  ZAPPER_HOST_NAME,
  applyZappedElements,
  clearZappedStyles,
  createElementZapper,
  generateResilientSelector,
} from '../zapper.ts';

describe('zapper', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('generates resilient selectors preferring stable IDs and semantic attributes over generated hashes', () => {
    document.body.innerHTML = `
      <div id="stable-promo">Promo</div>
      <div id="ember1234" data-testid="upsell-banner" class="x1abc2345 foo-bar">Banner</div>
      <div id=":r1:" class="css-1a2b3c widget-card">Widget</div>
      <section class="sidebar">
        <div class="box">First</div>
        <div class="box" id="target-box">Second</div>
      </section>
    `;

    expect(generateResilientSelector(document.getElementById('stable-promo')!, document)).toBe(
      '#stable-promo',
    );
    expect(generateResilientSelector(document.getElementById('ember1234')!, document)).toBe(
      'div[data-testid="upsell-banner"]',
    );
    expect(generateResilientSelector(document.getElementById(':r1:')!, document)).toBe(
      'div.widget-card',
    );
  });

  it('applies zapped stylesheet, silences hidden media, skips invalid selectors, and avoids double-counting', () => {
    document.body.innerHTML = `
      <div id="ad-box"><video autoplay></video></div>
      <div id="safe-box">Keep me</div>
    `;

    const video = document.querySelector('#ad-box video') as HTMLVideoElement;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    const mediaGuard = createMediaGuard({ doc: document });
    const recordHidden = vi.fn();

    const entries: ZappedElement[] = [
      {
        id: 'z1',
        platform: 'youtube',
        hostname: 'www.youtube.com',
        cssSelector: '#ad-box',
        label: 'Ad box',
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'z2',
        platform: 'youtube',
        hostname: 'www.youtube.com',
        cssSelector: 'div[invalid=unclosed',
        label: 'Broken selector',
        enabled: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const first = applyZappedElements({
      platform: 'youtube',
      hostname: 'www.youtube.com',
      zapped: entries,
      doc: document,
      mediaGuard,
      recordHidden,
    });

    expect(first).toBe(1);
    expect(recordHidden).toHaveBeenCalledWith('zapped', 1);
    const styleEl = document.getElementById(ZAPPED_STYLES_ID);
    expect(styleEl?.textContent).toContain('#ad-box');
    expect(styleEl?.textContent).toContain('display: none !important;');
    expect(styleEl?.textContent).not.toContain('invalid=unclosed');
    expect(video.muted).toBe(true);
    expect(pauseSpy).toHaveBeenCalled();

    // Second pass does not double-count
    const second = applyZappedElements({
      platform: 'youtube',
      hostname: 'www.youtube.com',
      zapped: entries,
      doc: document,
      mediaGuard,
      recordHidden,
    });
    expect(second).toBe(0);
    expect(recordHidden).toHaveBeenCalledTimes(1);

    clearZappedStyles(document);
    expect(document.getElementById(ZAPPED_STYLES_ID)).toBeNull();
  });

  it('activates Shadow DOM HUD, zaps clicked element, supports undo, ESC exit, and Alt+Shift+Z shortcut', async () => {
    document.body.innerHTML = `
      <aside id="annoying-rail">Trending clutter</aside>
      <input id="search-input" type="text" />
    `;

    const store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage();

    const zapper = createElementZapper({
      platform: 'youtube',
      hostname: 'www.youtube.com',
      doc: document,
      win: window,
      storageStore: store,
    });

    zapper.startShortcutListener();

    // Shortcut inside editable input must be ignored
    const input = document.getElementById('search-input')!;
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Z', altKey: true, shiftKey: true, bubbles: true }),
    );
    expect(zapper.isActive()).toBe(false);

    // Shortcut outside editable field activates zapper
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Z', altKey: true, shiftKey: true, bubbles: true }),
    );
    expect(zapper.isActive()).toBe(true);

    const host = document.querySelector(ZAPPER_HOST_NAME);
    expect(host?.shadowRoot).not.toBeNull();

    // Click element to zap it
    const target = document.getElementById('annoying-rail')!;
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    // Flush async persistence
    await new Promise((resolve) => setTimeout(resolve, 25));

    const saved = await store.getZappedElements();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.cssSelector).toBe('#annoying-rail');
    expect(document.getElementById(ZAPPED_STYLES_ID)?.textContent).toContain('#annoying-rail');

    // Undo button removes the last zap from storage & stylesheet
    const undoBtn = host!.shadowRoot!.querySelector('[data-fl-zapper-undo="true"]') as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(false);
    expect(undoBtn.textContent).toBe('Undo (1)');
    undoBtn.click();

    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(await store.getZappedElements()).toHaveLength(0);
    expect(document.getElementById(ZAPPED_STYLES_ID)).toBeNull();

    // Escape exits zapper mode
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(zapper.isActive()).toBe(false);
    expect(document.querySelector(ZAPPER_HOST_NAME)).toBeNull();

    zapper.destroy();
  });

  it('prevents pointerdown/mousedown leakage and preserves both optimistic hides on rapid clicks', async () => {
    document.body.innerHTML = `
      <div id="first-target">First</div>
      <div id="second-target">Second</div>
    `;

    const store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage();
    let releaseFirst!: () => void;
    const origAdd = store.addZappedElement.bind(store);
    let callCount = 0;
    vi.spyOn(store, 'addZappedElement').mockImplementation(async (input) => {
      callCount += 1;
      if (callCount === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return origAdd(input);
    });

    const zapper = createElementZapper({
      platform: 'youtube',
      hostname: 'www.youtube.com',
      doc: document,
      win: window,
      storageStore: store,
    });
    zapper.activate();

    const first = document.getElementById('first-target')!;
    const second = document.getElementById('second-target')!;

    const pd = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    first.dispatchEvent(pd);
    first.dispatchEvent(md);
    expect(pd.defaultPrevented).toBe(true);
    expect(md.defaultPrevented).toBe(true);

    // Rapidly zap two elements before first persistence resolves
    first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    second.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    const styleTextDuring = document.getElementById(ZAPPED_STYLES_ID)?.textContent ?? '';
    expect(styleTextDuring).toContain('#first-target');
    expect(styleTextDuring).toContain('#second-target');

    // Allow sendRequest fallback to enter store.addZappedElement so the second save resolves while the first is still pending
    await new Promise((resolve) => setTimeout(resolve, 20));
    const styleTextMidFlight = document.getElementById(ZAPPED_STYLES_ID)?.textContent ?? '';
    expect(styleTextMidFlight).toContain('#first-target');
    expect(styleTextMidFlight).toContain('#second-target');

    releaseFirst?.();
    await new Promise((resolve) => setTimeout(resolve, 30));

    const styleTextAfter = document.getElementById(ZAPPED_STYLES_ID)?.textContent ?? '';
    expect(styleTextAfter).toContain('#first-target');
    expect(styleTextAfter).toContain('#second-target');

    zapper.destroy();
  });

  it('zaps and applies elements globally on arbitrary non-social websites with platform "web"', async () => {
    document.body.innerHTML = `<div id="newsletter-popup">Subscribe</div>`;
    const store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage();

    const zapper = createElementZapper({
      platform: 'web',
      hostname: 'news.ycombinator.com',
      doc: document,
      win: window,
      storageStore: store,
    });
    zapper.activate();
    document
      .getElementById('newsletter-popup')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 25));

    const saved = await store.getZappedElements();
    expect(saved).toHaveLength(1);
    expect(saved[0]?.platform).toBe('web');
    expect(saved[0]?.hostname).toBe('news.ycombinator.com');

    // Does NOT leak onto an unrelated website
    clearZappedStyles(document);
    const otherHidden = applyZappedElements({
      platform: 'web',
      hostname: 'unrelated.example',
      zapped: saved,
      doc: document,
    });
    expect(otherHidden).toBe(0);
    expect(document.getElementById(ZAPPED_STYLES_ID)).toBeNull();

    // Applies cleanly on matching domain
    const matchingHidden = applyZappedElements({
      platform: 'web',
      hostname: 'www.news.ycombinator.com',
      zapped: saved,
      doc: document,
    });
    expect(matchingHidden).toBe(1);
    expect(document.getElementById(ZAPPED_STYLES_ID)?.textContent).toContain(
      '#newsletter-popup',
    );

    zapper.destroy();
  });

  it('falls back safely when crypto.randomUUID is unavailable on insecure http:// pages', async () => {
    document.body.innerHTML = `<div id="http-banner">Banner</div>`;
    const sendSpy = vi
      .spyOn(fakeBrowser.runtime, 'sendMessage')
      .mockRejectedValueOnce(new Error('Background unavailable'));
    const origRandomUUID = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    const zapper = createElementZapper({
      platform: 'web',
      hostname: 'intranet.local',
      doc: document,
      win: window,
    });
    try {
      zapper.activate();
      document
        .getElementById('http-banner')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 35));

      const raw = await fakeBrowser.storage.local.get('fl:zapped');
      const saved = raw['fl:zapped'] as Array<{ id: string; platform: string; hostname: string }>;
      expect(saved).toHaveLength(1);
      expect(saved[0]?.id).toMatch(/^zap-\d+-/);
      expect(saved[0]?.platform).toBe('web');
      expect(saved[0]?.hostname).toBe('intranet.local');
    } finally {
      zapper.destroy();
      Object.defineProperty(crypto, 'randomUUID', {
        value: origRandomUUID,
        configurable: true,
        writable: true,
      });
      sendSpy.mockRestore();
    }
  });
});
