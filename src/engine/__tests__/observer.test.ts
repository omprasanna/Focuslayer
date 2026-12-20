// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScopedObserver } from '../observer.ts';
import { PLACEHOLDER_BANNER_ATTR } from '../placeholder.ts';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('scopedObserver', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('attaches to matching feed container and batches added nodes', async () => {
    const feed = document.createElement('div');
    feed.id = 'feed-root';
    document.body.appendChild(feed);

    const observer = createScopedObserver({
      containerSelectors: ['#feed-root'],
      throttleMs: 10,
    });

    const processor = vi.fn();
    observer.registerProcessor('test', processor);
    observer.start();

    expect(observer.getObservedTarget()).toBe(feed);

    const item1 = document.createElement('article');
    const nested = document.createElement('span');
    item1.appendChild(nested);
    const item2 = document.createElement('article');
    feed.appendChild(item1);
    feed.appendChild(item2);

    // Internal placeholder banner must be ignored
    const banner = document.createElement('div');
    banner.setAttribute(PLACEHOLDER_BANNER_ATTR, 'true');
    feed.appendChild(banner);

    await wait(50);

    expect(processor).toHaveBeenCalledTimes(1);
    const [roots, ctx] = processor.mock.calls[0]!;
    expect(ctx.isFullScan).toBe(false);
    expect(roots).toEqual([item1, item2]);

    observer.stop();
  });

  it('falls back to document.body, upgrades automatically on flush, and switches off hidden containers', async () => {
    const observer = createScopedObserver({
      containerSelectors: ['#late-feed'],
      throttleMs: 10,
    });
    observer.start();

    expect(observer.getObservedTarget()).toBe(document.body);

    const lateFeed = document.createElement('div');
    lateFeed.id = 'late-feed';
    document.body.appendChild(lateFeed);

    await wait(50);
    expect(observer.getObservedTarget()).toBe(lateFeed);

    // Mark first container hidden and mount a second visible one -> rescope switches
    lateFeed.setAttribute('hidden', '');
    const visibleFeed = document.createElement('div');
    visibleFeed.id = 'late-feed';
    document.body.appendChild(visibleFeed);

    expect(observer.rescope()).toBe(true);
    expect(observer.getObservedTarget()).toBe(visibleFeed);

    observer.stop();
  });

  it('skips detached nodes and isolates processor errors', async () => {
    const feed = document.createElement('div');
    feed.id = 'feed-root';
    document.body.appendChild(feed);

    const observer = createScopedObserver({
      containerSelectors: ['#feed-root'],
      throttleMs: 10,
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failingProcessor = vi.fn(() => {
      throw new Error('boom');
    });
    const healthyProcessor = vi.fn();

    observer.registerProcessor('failing', failingProcessor);
    observer.registerProcessor('healthy', healthyProcessor);
    observer.start();

    const transient = document.createElement('article');
    feed.appendChild(transient);
    transient.remove();

    const attached = document.createElement('article');
    feed.appendChild(attached);

    await wait(50);

    expect(failingProcessor).toHaveBeenCalledTimes(1);
    expect(healthyProcessor).toHaveBeenCalledTimes(1);
    expect(healthyProcessor.mock.calls[0]?.[0]).toEqual([attached]);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    observer.stop();
  });
});
