// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMediaGuard } from '../mediaGuard.ts';

describe('mediaGuard', () => {
  let guard: ReturnType<typeof createMediaGuard>;

  beforeEach(() => {
    document.body.innerHTML = '';
    guard = createMediaGuard();
    guard.start();
  });

  afterEach(() => {
    guard.stop();
  });

  it('pauses, mutes, and disables autoplay for media inside hidden containers', () => {
    const container = document.createElement('div');
    const video = document.createElement('video');
    video.muted = false;
    video.autoplay = true;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    container.appendChild(video);
    document.body.appendChild(container);

    const silenced = guard.silenceMediaInContainer(container);
    expect(silenced).toBe(1);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(video.muted).toBe(true);
    expect(video.autoplay).toBe(false);
    expect(video.dataset.flMediaGuarded).toBe('true');

    // Subsequent play event leak must be paused again
    video.dispatchEvent(new Event('play', { bubbles: false }));
    expect(pauseSpy).toHaveBeenCalledTimes(2);
    expect(video.muted).toBe(true);

    // Releasing restores original flags
    const released = guard.releaseMediaInContainer(container);
    expect(released).toBe(1);
    expect(video.muted).toBe(false);
    expect(video.autoplay).toBe(true);
    expect(video.dataset.flMediaGuarded).toBeUndefined();
  });

  it('blocks play leaks on videos inside data-fl-hidden-content ancestors', () => {
    const wrapper = document.createElement('div');
    wrapper.setAttribute('data-fl-hidden-content', 'true');
    const video = document.createElement('video');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    wrapper.appendChild(video);
    document.body.appendChild(wrapper);

    video.dispatchEvent(new Event('play', { bubbles: false }));
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(video.muted).toBe(true);
  });

  it('blocks autoplay when stopAutoplay is enabled but allows user-initiated play', () => {
    const player = document.createElement('div');
    player.setAttribute('data-fl-player', 'true');
    const video = document.createElement('video');
    const playBtn = document.createElement('button');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    player.appendChild(video);
    player.appendChild(playBtn);
    document.body.appendChild(player);

    guard.setStopAutoplay(true);

    // Unprompted autoplay is paused without muting
    video.dispatchEvent(new Event('play', { bubbles: false }));
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(video.muted).toBe(false);

    // User click on player button allows playback
    playBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    video.dispatchEvent(new Event('play', { bubbles: false }));
    expect(pauseSpy).toHaveBeenCalledTimes(1);

    // Mid-playback buffering (`playing`) after gesture window expires must NOT pause
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(5000);
      video.dispatchEvent(new Event('playing', { bubbles: false }));
      expect(pauseSpy).toHaveBeenCalledTimes(1);

      // Re-applying setStopAutoplay(true) must NOT pause actively watched video
      Object.defineProperty(video, 'paused', {
        configurable: true,
        get: () => false,
      });
      guard.setStopAutoplay(true);
      expect(pauseSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }

    // Ending playback revokes user allowance so Up-Next autoplay is paused
    video.dispatchEvent(new Event('ended', { bubbles: false }));
    video.dispatchEvent(new Event('play', { bubbles: false }));
    expect(pauseSpy).toHaveBeenCalledTimes(2);
  });

  it('ignores non-playback scroll keys while allowing playback keys inside player', () => {
    const player = document.createElement('div');
    player.setAttribute('data-fl-player', 'true');
    const video = document.createElement('video');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    player.appendChild(video);
    document.body.appendChild(player);

    guard.setStopAutoplay(true);

    // Scroll key must NOT allow autoplay
    player.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    video.dispatchEvent(new Event('play', { bubbles: false }));
    expect(pauseSpy).toHaveBeenCalledTimes(1);

    // Playback key 'k' inside player allows playback
    player.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', bubbles: true }),
    );
    video.dispatchEvent(new Event('play', { bubbles: false }));
    expect(pauseSpy).toHaveBeenCalledTimes(1);
  });

  it('releases all guarded media via releaseAll()', () => {
    const video = document.createElement('video');
    video.muted = false;
    video.autoplay = true;
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    document.body.appendChild(video);

    guard.silenceElement(video);
    expect(video.muted).toBe(true);
    expect(video.dataset.flMediaGuarded).toBe('true');

    expect(guard.releaseAll()).toBe(1);
    expect(video.muted).toBe(false);
    expect(video.autoplay).toBe(true);
    expect(video.dataset.flMediaGuarded).toBeUndefined();
  });

  it('eagerly silences media inside collapsed ancestors and skips hidden players on body playback keys', () => {
    // 1. Lazily mounted child inside an already-collapsed placeholder host
    const host = document.createElement('div');
    host.setAttribute('data-fl-placeholder-host', 'true');
    const lazyChild = document.createElement('div');
    const lazyVideo = document.createElement('video');
    lazyVideo.muted = false;
    lazyVideo.autoplay = true;
    vi.spyOn(lazyVideo, 'pause').mockImplementation(() => {});
    lazyChild.appendChild(lazyVideo);
    host.appendChild(lazyChild);
    document.body.appendChild(host);

    expect(guard.scanHiddenMedia([lazyChild])).toBe(1);
    expect(lazyVideo.muted).toBe(true);
    expect(lazyVideo.autoplay).toBe(false);

    // 2. Body-level 'k' skips [hidden] player and activates the visible player
    const hiddenPlayer = document.createElement('div');
    hiddenPlayer.setAttribute('data-fl-player', 'true');
    hiddenPlayer.setAttribute('hidden', '');
    const hiddenVideo = document.createElement('video');
    const hiddenPause = vi.spyOn(hiddenVideo, 'pause').mockImplementation(() => {});
    hiddenPlayer.appendChild(hiddenVideo);

    const visiblePlayer = document.createElement('div');
    visiblePlayer.setAttribute('data-fl-player', 'true');
    const visibleVideo = document.createElement('video');
    const visiblePause = vi.spyOn(visibleVideo, 'pause').mockImplementation(() => {});
    visiblePlayer.appendChild(visibleVideo);

    document.body.appendChild(hiddenPlayer);
    document.body.appendChild(visiblePlayer);

    guard.setStopAutoplay(true);
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', bubbles: true }),
    );

    hiddenVideo.dispatchEvent(new Event('play', { bubbles: false }));
    visibleVideo.dispatchEvent(new Event('play', { bubbles: false }));
    expect(hiddenPause).toHaveBeenCalledTimes(1);
    expect(visiblePause).not.toHaveBeenCalled();
  });
});
