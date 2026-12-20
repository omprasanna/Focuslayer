// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMediaGuard } from '../mediaGuard.ts';
import {
  HIDDEN_CONTENT_ATTR,
  PLACEHOLDER_BANNER_ATTR,
  PLACEHOLDER_HOST_ATTR,
  collapseWithPlaceholder,
  isCollapsedPlaceholder,
  restorePlaceholdersByRule,
} from '../placeholder.ts';

describe('placeholder', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('preserves original DOM nodes, hides children, silences media, and is idempotent', () => {
    const mediaGuard = createMediaGuard();
    const shelf = document.createElement('ytd-reel-shelf-renderer');
    const content = document.createElement('div');
    content.id = 'items';
    const video = document.createElement('video');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    content.appendChild(video);
    shelf.appendChild(content);
    document.body.appendChild(shelf);

    const first = collapseWithPlaceholder(shelf, {
      ruleKey: 'hide_shorts_home',
      contentType: 'shorts',
      label: 'Shorts',
      mediaGuard,
    });
    expect(first).toBe(true);
    expect(isCollapsedPlaceholder(shelf)).toBe(true);
    expect(shelf.getAttribute(PLACEHOLDER_HOST_ATTR)).toBe('true');

    // Original node still in DOM, only marked hidden
    expect(shelf.contains(content)).toBe(true);
    expect(content.getAttribute(HIDDEN_CONTENT_ATTR)).toBe('true');
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(video.muted).toBe(true);

    // Exactly one compact banner injected with non-live note role
    const banners = shelf.querySelectorAll(`[${PLACEHOLDER_BANNER_ATTR}="true"]`);
    expect(banners.length).toBe(1);
    expect(banners[0]?.getAttribute('role')).toBe('note');
    expect(banners[0]?.hasAttribute('aria-live')).toBe(false);

    // Lazily appended child inside an already-collapsed host is hidden on re-collapse
    const lazyChild = document.createElement('div');
    lazyChild.id = 'lazy-item';
    shelf.appendChild(lazyChild);

    // Nested element inside collapsed host must not get a nested placeholder banner
    expect(
      collapseWithPlaceholder(lazyChild, {
        ruleKey: 'hide_shorts_home',
        contentType: 'shorts',
        mediaGuard,
      }),
    ).toBe(false);
    expect(isCollapsedPlaceholder(lazyChild)).toBe(false);

    // Calling again on host is idempotent, returns false, and hides lazyChild
    const second = collapseWithPlaceholder(shelf, {
      ruleKey: 'hide_shorts_home',
      contentType: 'shorts',
      label: 'Shorts',
      mediaGuard,
    });
    expect(second).toBe(false);
    expect(lazyChild.getAttribute(HIDDEN_CONTENT_ATTR)).toBe('true');
    expect(
      shelf.querySelectorAll(`[${PLACEHOLDER_BANNER_ATTR}="true"]`).length,
    ).toBe(1);
  });

  it('restores collapsed placeholders by ruleKey (including special characters) and releases media', () => {
    const mediaGuard = createMediaGuard();
    const shelf = document.createElement('section');
    const inner = document.createElement('div');
    const video = document.createElement('video');
    vi.spyOn(video, 'pause').mockImplementation(() => {});
    inner.appendChild(video);
    shelf.appendChild(inner);
    document.body.appendChild(shelf);

    const trickyRule = 'hide\\"shorts\\special';
    collapseWithPlaceholder(shelf, {
      ruleKey: trickyRule,
      contentType: 'shorts',
      mediaGuard,
    });

    const restored = restorePlaceholdersByRule(
      trickyRule,
      document,
      mediaGuard,
    );
    expect(restored).toBe(1);
    expect(isCollapsedPlaceholder(shelf)).toBe(false);
    expect(inner.hasAttribute(HIDDEN_CONTENT_ATTR)).toBe(false);
    expect(
      shelf.querySelector(`[${PLACEHOLDER_BANNER_ATTR}="true"]`),
    ).toBeNull();
    expect(video.muted).toBe(false);
  });
});
