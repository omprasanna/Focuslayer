export interface MediaGuardOptions {
  doc?: Document;
  userGestureWindowMs?: number;
}

interface SavedMediaState {
  muted: boolean;
  autoplay: boolean;
}

const HIDDEN_ANCESTOR_SELECTOR =
  '[data-fl-hidden-content="true"], [data-fl-placeholder-host="true"]';
const MEDIA_SELECTOR = 'video, audio';
const PLAYER_CONTAINER_SELECTOR =
  'ytd-player, .html5-video-player, [data-fl-player], figure';
const PLAYBACK_KEYS = new Set([' ', 'Enter', 'k', 'K']);
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const BROAD_CONTAINER_TAGS = new Set(['BODY', 'HTML', 'MAIN', 'SECTION']);

function isMediaElement(
  value: unknown,
  doc: Document,
): value is HTMLMediaElement {
  if (typeof value !== 'object' || value === null) return false;
  const view = doc.defaultView;
  if (view?.HTMLMediaElement && value instanceof view.HTMLMediaElement) {
    return true;
  }
  if (
    typeof HTMLMediaElement !== 'undefined' &&
    value instanceof HTMLMediaElement
  ) {
    return true;
  }
  return (
    'tagName' in value &&
    (value.tagName === 'VIDEO' || value.tagName === 'AUDIO')
  );
}

function safePause(media: HTMLMediaElement): void {
  try {
    media.pause();
  } catch {
    // Ignore pause errors on detached or uninitialized media elements.
  }
}

/**
 * Silences and pauses media elements inside hidden containers, intercepts
 * background `play` / `playing` leaks, and enforces optional global
 * `stopAutoplay` without blocking intentional user-initiated playback.
 */
export function createMediaGuard(options: MediaGuardOptions = {}) {
  const doc = options.doc ?? document;
  const userGestureWindowMs = options.userGestureWindowMs ?? 1000;

  const guardedMedia = new WeakSet<HTMLMediaElement>();
  const savedState = new WeakMap<HTMLMediaElement, SavedMediaState>();
  const pendingGestureTargets = new WeakSet<HTMLMediaElement>();
  const userAllowedMedia = new WeakMap<HTMLMediaElement, string>();
  let stopAutoplay = false;
  let pendingUserGestureAt = 0;
  let started = false;

  function getMediaSourceKey(media: HTMLMediaElement): string {
    return media.currentSrc || media.getAttribute('src') || '';
  }

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target && typeof target === 'object')) return false;
    if ('isContentEditable' in target && target.isContentEditable === true) {
      return true;
    }
    if ('tagName' in target && typeof target.tagName === 'string') {
      return EDITABLE_TAGS.has(target.tagName.toUpperCase());
    }
    return false;
  }

  function markContainerMediaPending(scope: ParentNode): void {
    const mediaNodes = scope.querySelectorAll(MEDIA_SELECTOR);
    for (const node of mediaNodes) {
      if (isMediaElement(node, doc)) {
        pendingGestureTargets.add(node);
      }
    }
  }

  function markNearbyMediaActivated(target: EventTarget | null): void {
    if (!(target && typeof target === 'object' && 'closest' in target)) {
      return;
    }

    const element = target as Element;
    if (isMediaElement(element, doc)) {
      pendingUserGestureAt = Date.now();
      pendingGestureTargets.add(element);
      return;
    }

    const container = element.closest(PLAYER_CONTAINER_SELECTOR);
    if (container) {
      pendingUserGestureAt = Date.now();
      markContainerMediaPending(container);
      return;
    }

    const parent = element.parentElement;
    if (
      parent &&
      parent !== doc.body &&
      parent !== doc.documentElement &&
      !BROAD_CONTAINER_TAGS.has(parent.tagName.toUpperCase())
    ) {
      pendingUserGestureAt = Date.now();
      markContainerMediaPending(parent);
    }
  }

  function silenceElement(media: HTMLMediaElement): boolean {
    const wasGuarded = guardedMedia.has(media);
    if (!savedState.has(media)) {
      savedState.set(media, {
        muted: media.muted,
        autoplay: media.autoplay,
      });
    }

    guardedMedia.add(media);
    media.dataset.flMediaGuarded = 'true';
    media.muted = true;
    media.autoplay = false;
    safePause(media);
    return !wasGuarded;
  }

  function releaseElement(media: HTMLMediaElement): boolean {
    if (!guardedMedia.has(media)) return false;

    const previous = savedState.get(media);
    guardedMedia.delete(media);
    delete media.dataset.flMediaGuarded;

    if (previous) {
      media.muted = previous.muted;
      media.autoplay = previous.autoplay;
      savedState.delete(media);
    }
    return true;
  }

  function silenceMediaInContainer(root: ParentNode): number {
    let silencedCount = 0;
    if (isMediaElement(root, doc)) {
      if (silenceElement(root)) silencedCount += 1;
    }
    const nodes = root.querySelectorAll(MEDIA_SELECTOR);
    for (const node of nodes) {
      if (isMediaElement(node, doc)) {
        if (silenceElement(node)) silencedCount += 1;
      }
    }
    return silencedCount;
  }

  function releaseMediaInContainer(root: ParentNode): number {
    let releasedCount = 0;
    if (isMediaElement(root, doc)) {
      if (!root.closest(HIDDEN_ANCESTOR_SELECTOR) && releaseElement(root)) {
        releasedCount += 1;
      }
    }
    const nodes = root.querySelectorAll(MEDIA_SELECTOR);
    for (const node of nodes) {
      if (
        isMediaElement(node, doc) &&
        !node.closest(HIDDEN_ANCESTOR_SELECTOR) &&
        releaseElement(node)
      ) {
        releasedCount += 1;
      }
    }
    return releasedCount;
  }

  function releaseAll(): number {
    let releasedCount = 0;
    const nodes = doc.querySelectorAll('[data-fl-media-guarded="true"]');
    for (const node of nodes) {
      if (isMediaElement(node, doc) && releaseElement(node)) {
        releasedCount += 1;
      }
    }
    return releasedCount;
  }

  function scanHiddenMedia(
    roots: readonly Element[],
    hiddenSelectors: readonly string[] = [],
  ): number {
    let silencedCount = 0;
    const selectors = [HIDDEN_ANCESTOR_SELECTOR, ...hiddenSelectors];

    for (const root of roots) {
      for (const selector of selectors) {
        if (!selector.trim()) continue;
        try {
          if (root.matches(selector) || root.closest(selector) !== null) {
            silencedCount += silenceMediaInContainer(root);
          }
          const matched = root.querySelectorAll(selector);
          for (const container of matched) {
            silencedCount += silenceMediaInContainer(container);
          }
        } catch {
          // Skip invalid selectors silently so host pages never break.
        }
      }
    }

    return silencedCount;
  }

  function isHiddenOrGuarded(media: HTMLMediaElement): boolean {
    if (guardedMedia.has(media)) return true;
    return media.closest(HIDDEN_ANCESTOR_SELECTOR) !== null;
  }

  function hasRecentGestureFor(media: HTMLMediaElement): boolean {
    if (!pendingGestureTargets.has(media)) return false;
    return Date.now() - pendingUserGestureAt <= userGestureWindowMs;
  }

  function isUserAllowed(media: HTMLMediaElement): boolean {
    const currentSrc = getMediaSourceKey(media);
    if (userAllowedMedia.has(media)) {
      if (userAllowedMedia.get(media) === currentSrc) {
        return true;
      }
      userAllowedMedia.delete(media);
      pendingGestureTargets.delete(media);
    }
    if (hasRecentGestureFor(media)) {
      userAllowedMedia.set(media, currentSrc);
      return true;
    }
    return false;
  }

  const handlePlayEvent = (event: Event): void => {
    const target = event.target;
    if (!isMediaElement(target, doc)) return;

    if (isHiddenOrGuarded(target)) {
      silenceElement(target);
      return;
    }

    if (stopAutoplay && !isUserAllowed(target)) {
      // Prevent autoplay without muting so user-triggered play retains volume.
      target.autoplay = false;
      safePause(target);
    }
  };

  const handleEndedEvent = (event: Event): void => {
    const target = event.target;
    if (!isMediaElement(target, doc)) return;
    userAllowedMedia.delete(target);
    pendingGestureTargets.delete(target);
  };

  const handlePointerDown = (event: Event): void => {
    markNearbyMediaActivated(event.target);
  };

  const handleKeydown = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (!PLAYBACK_KEYS.has(keyEvent.key)) return;
    if (isEditableTarget(event.target)) return;

    if (
      event.target === doc.body ||
      event.target === doc.documentElement
    ) {
      const players = doc.querySelectorAll(
        'ytd-player, .html5-video-player, [data-fl-player]',
      );
      let visiblePlayer: Element | null = null;
      for (const candidate of players) {
        if (
          !candidate.closest(
            `[hidden], ${HIDDEN_ANCESTOR_SELECTOR}`,
          )
        ) {
          visiblePlayer = candidate;
          break;
        }
      }
      if (visiblePlayer) {
        pendingUserGestureAt = Date.now();
        markContainerMediaPending(visiblePlayer);
      }
      return;
    }

    markNearbyMediaActivated(event.target);
  };

  function setStopAutoplay(enabled: boolean): void {
    stopAutoplay = enabled;
    if (!enabled) return;

    const nodes = doc.querySelectorAll(MEDIA_SELECTOR);
    for (const node of nodes) {
      if (isMediaElement(node, doc) && !isUserAllowed(node)) {
        node.autoplay = false;
        if (!node.paused) {
          safePause(node);
        }
      }
    }
  }

  function start(): void {
    if (started) return;
    started = true;
    doc.addEventListener('play', handlePlayEvent, { capture: true });
    doc.addEventListener('playing', handlePlayEvent, { capture: true });
    doc.addEventListener('ended', handleEndedEvent, { capture: true });
    doc.addEventListener('pointerdown', handlePointerDown, {
      capture: true,
      passive: true,
    });
    doc.addEventListener('keydown', handleKeydown, {
      capture: true,
      passive: true,
    });
  }

  function stop(): void {
    if (!started) return;
    started = false;
    doc.removeEventListener('play', handlePlayEvent, { capture: true });
    doc.removeEventListener('playing', handlePlayEvent, { capture: true });
    doc.removeEventListener('ended', handleEndedEvent, { capture: true });
    doc.removeEventListener('pointerdown', handlePointerDown, { capture: true });
    doc.removeEventListener('keydown', handleKeydown, { capture: true });
  }

  return {
    silenceElement,
    releaseElement,
    silenceMediaInContainer,
    releaseMediaInContainer,
    releaseAll,
    scanHiddenMedia,
    isUserAllowed,
    setStopAutoplay,
    start,
    stop,
  };
}

export type MediaGuard = ReturnType<typeof createMediaGuard>;
