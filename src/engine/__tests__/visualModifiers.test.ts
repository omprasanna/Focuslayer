// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMediaGuard } from '../mediaGuard.ts';
import {
  AUTOPLAY_SUPPRESSED_ATTR,
  BLUR_REVEAL_ATTR,
  VISUAL_MODIFIER_STYLES_ID,
  createVisualModifiersController,
} from '../visualModifiers.ts';

describe('visualModifiers', () => {
  let mediaGuard: ReturnType<typeof createMediaGuard>;
  let controller: ReturnType<typeof createVisualModifiersController>;

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    document.documentElement.removeAttribute(BLUR_REVEAL_ATTR);
    mediaGuard = createMediaGuard();
    mediaGuard.start();
    controller = createVisualModifiersController({ mediaGuard });
    controller.start();
  });

  afterEach(() => {
    controller.destroy();
    mediaGuard.stop();
  });

  it('injects grayscale and strict/hover-reveal blur thumbnail styles cleanly', () => {
    controller.apply({
      stopAutoplay: false,
      blurThumbnails: true,
      grayscaleMode: true,
    });

    const styleEl = document.getElementById(VISUAL_MODIFIER_STYLES_ID);
    expect(styleEl).not.toBeNull();
    expect(styleEl?.textContent).toContain('grayscale(100%)');
    expect(styleEl?.textContent).toContain('blur(12px)');
    expect(styleEl?.textContent).not.toContain('img:hover');
    expect(styleEl?.textContent).not.toContain('video:hover');
    expect(document.documentElement.hasAttribute(BLUR_REVEAL_ATTR)).toBe(false);

    // Optional hover reveal mode sets attribute on <html>
    controller.apply(
      { stopAutoplay: false, blurThumbnails: true, grayscaleMode: false },
      { blurRevealMode: 'hover-reveal' },
    );
    expect(document.documentElement.getAttribute(BLUR_REVEAL_ATTR)).toBe('hover');

    // Disabling blur removes reveal attribute
    controller.apply({
      stopAutoplay: false,
      blurThumbnails: false,
      grayscaleMode: false,
    });
    expect(document.documentElement.hasAttribute(BLUR_REVEAL_ATTR)).toBe(false);
  });

  it('stops video autoplay on initial load, hover, and canplay, then restores on OFF', () => {
    const video = document.createElement('video');
    video.setAttribute('autoplay', '');
    video.setAttribute('preload', 'auto');
    video.autoplay = true;
    Object.defineProperty(video, 'paused', {
      value: false,
      configurable: true,
    });
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    document.body.appendChild(video);

    controller.apply({
      stopAutoplay: true,
      blurThumbnails: false,
      grayscaleMode: false,
    });

    // Initial load enforcement (called by mediaGuard + visualModifiers)
    expect(video.autoplay).toBe(false);
    expect(video.hasAttribute('autoplay')).toBe(false);
    expect(video.getAttribute('preload')).toBe('metadata');
    const callsAfterInit = pauseSpy.mock.calls.length;
    expect(callsAfterInit).toBeGreaterThanOrEqual(1);

    // Hover / preview trigger pauses again without user click
    video.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(pauseSpy).toHaveBeenCalledTimes(callsAfterInit + 1);

    // Scroll-into-view / canplay trigger pauses again
    video.dispatchEvent(new Event('canplay', { bubbles: false }));
    expect(pauseSpy).toHaveBeenCalledTimes(callsAfterInit + 2);

    // Turning OFF restores original video attributes and clears suppressed marker
    controller.apply({
      stopAutoplay: false,
      blurThumbnails: false,
      grayscaleMode: false,
    });
    expect(video.autoplay).toBe(true);
    expect(video.hasAttribute('autoplay')).toBe(true);
    expect(video.getAttribute('preload')).toBe('auto');
    expect(video.hasAttribute(AUTOPLAY_SUPPRESSED_ATTR)).toBe(false);
  });

  it('does not pause a user-activated video on hover or mid-playback canplay after gesture window expires', () => {
    const player = document.createElement('div');
    player.setAttribute('data-fl-player', 'true');
    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', {
      value: false,
      configurable: true,
    });
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    player.appendChild(video);
    document.body.appendChild(player);

    controller.apply({
      stopAutoplay: true,
      blurThumbnails: false,
      grayscaleMode: false,
    });
    const initialPauses = pauseSpy.mock.calls.length;

    // User initiates playback on the player
    player.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    video.dispatchEvent(new Event('play', { bubbles: false }));

    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(5000);
      video.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      video.dispatchEvent(new Event('canplay', { bubbles: false }));
      expect(pauseSpy).toHaveBeenCalledTimes(initialPauses);
    } finally {
      vi.useRealTimers();
    }
  });
});
