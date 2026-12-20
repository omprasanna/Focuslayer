import type { VisualModifiers } from '../types/index.ts';
import type { MediaGuard } from './mediaGuard.ts';

export const VISUAL_MODIFIER_STYLES_ID = 'focuslayer-visual-modifiers';
export const BLUR_REVEAL_ATTR = 'data-fl-blur-reveal';
export const AUTOPLAY_SUPPRESSED_ATTR = 'data-fl-autoplay-suppressed';

export type BlurRevealMode = 'strict' | 'hover-reveal';

export interface VisualModifiersControllerOptions {
  doc?: Document;
  mediaGuard?: Pick<MediaGuard, 'setStopAutoplay' | 'isUserAllowed'>;
  blurRevealMode?: BlurRevealMode;
}

interface SavedVideoPlaybackAttrs {
  autoplay: boolean;
  hadAutoplayAttr: boolean;
  loop: boolean;
  hadLoopAttr: boolean;
  preload: string;
  hadPreloadAttr: boolean;
}

const VISUAL_MODIFIERS_CSS = `
/* Full-site grayscale mode */
html[data-fl-global-grayscale-mode] {
  filter: grayscale(100%) !important;
}

/* Cross-platform thumbnail blur (strict by default) */
html[data-fl-global-blur-thumbnails] [data-fl-blur-target="true"] {
  filter: blur(12px) !important;
  transition: filter 150ms ease;
}

/* Optional subtle hover reveal when opted in */
html[data-fl-global-blur-thumbnails][data-fl-blur-reveal="hover"] [data-fl-blur-target="true"]:hover,
html[data-fl-global-blur-thumbnails][data-fl-blur-reveal="hover"] [data-fl-blur-target="true"]:focus-within {
  filter: blur(2px) !important;
}
`.trim();

function isVideoElement(
  value: unknown,
  doc: Document,
): value is HTMLVideoElement {
  if (typeof value !== 'object' || value === null) return false;
  const view = doc.defaultView;
  if (view?.HTMLVideoElement && value instanceof view.HTMLVideoElement) {
    return true;
  }
  if (
    typeof HTMLVideoElement !== 'undefined' &&
    value instanceof HTMLVideoElement
  ) {
    return true;
  }
  return 'tagName' in value && value.tagName === 'VIDEO';
}

function safePause(video: HTMLVideoElement): void {
  try {
    video.pause();
  } catch {
    // Ignore pause errors on detached or uninitialized media elements.
  }
}

/**
 * Manages cross-platform visual and playback modifiers:
 * - Stop Video Autoplay (initial load, hover preview, scroll-into-view)
 * - Blur Thumbnails (strict blur or subtle hover reveal)
 * - Full-Site Grayscale Mode (`filter: grayscale(100%)`)
 */
export function createVisualModifiersController(
  options: VisualModifiersControllerOptions = {},
) {
  const doc = options.doc ?? document;
  const mediaGuard = options.mediaGuard;
  let blurRevealMode: BlurRevealMode = options.blurRevealMode ?? 'strict';
  let stopAutoplayEnabled = false;
  let started = false;
  let lastPointerDownAt = 0;

  const savedVideos = new WeakMap<HTMLVideoElement, SavedVideoPlaybackAttrs>();

  function ensureStyleElement(): HTMLStyleElement {
    const existing = doc.getElementById(VISUAL_MODIFIER_STYLES_ID);
    if (existing && existing.tagName === 'STYLE') {
      if (existing.textContent !== VISUAL_MODIFIERS_CSS) {
        existing.textContent = VISUAL_MODIFIERS_CSS;
      }
      return existing as HTMLStyleElement;
    }

    const styleEl = doc.createElement('style');
    styleEl.id = VISUAL_MODIFIER_STYLES_ID;
    styleEl.textContent = VISUAL_MODIFIERS_CSS;
    const parent = doc.head ?? doc.documentElement;
    parent?.appendChild(styleEl);
    return styleEl;
  }

  function suppressAutoplayOnVideo(video: HTMLVideoElement): void {
    if (mediaGuard?.isUserAllowed(video)) {
      return;
    }

    if (!savedVideos.has(video)) {
      savedVideos.set(video, {
        autoplay: video.autoplay,
        hadAutoplayAttr: video.hasAttribute('autoplay'),
        loop: video.loop,
        hadLoopAttr: video.hasAttribute('loop'),
        preload: video.getAttribute('preload') ?? '',
        hadPreloadAttr: video.hasAttribute('preload'),
      });
    }

    video.setAttribute(AUTOPLAY_SUPPRESSED_ATTR, 'true');
    video.autoplay = false;
    video.removeAttribute('autoplay');
    if (video.getAttribute('preload') === 'auto') {
      video.setAttribute('preload', 'metadata');
    }

    const userAllowed = !mediaGuard && Date.now() - lastPointerDownAt <= 1000;
    if (!userAllowed && !video.paused) {
      safePause(video);
    }
  }

  function restoreVideo(video: HTMLVideoElement): void {
    const saved = savedVideos.get(video);
    video.removeAttribute(AUTOPLAY_SUPPRESSED_ATTR);
    if (!saved) return;

    video.autoplay = saved.autoplay;
    if (saved.hadAutoplayAttr) {
      video.setAttribute('autoplay', '');
    } else {
      video.removeAttribute('autoplay');
    }

    video.loop = saved.loop;
    if (saved.hadLoopAttr) {
      video.setAttribute('loop', '');
    } else {
      video.removeAttribute('loop');
    }

    if (saved.hadPreloadAttr) {
      video.setAttribute('preload', saved.preload);
    } else {
      video.removeAttribute('preload');
    }

    savedVideos.delete(video);
  }

  function restoreAllVideos(): void {
    const videos = doc.querySelectorAll(
      `video[${AUTOPLAY_SUPPRESSED_ATTR}="true"]`,
    );
    for (const node of videos) {
      if (isVideoElement(node, doc)) {
        restoreVideo(node);
      }
    }
  }

  function enforceOnRoots(roots: readonly Element[]): number {
    if (!stopAutoplayEnabled) return 0;

    let touched = 0;
    for (const root of roots) {
      if (isVideoElement(root, doc)) {
        suppressAutoplayOnVideo(root);
        touched += 1;
      }
      const videos = root.querySelectorAll('video');
      for (const video of videos) {
        if (isVideoElement(video, doc)) {
          suppressAutoplayOnVideo(video);
          touched += 1;
        }
      }
    }
    return touched;
  }

  function syncBlurRevealAttr(blurEnabled: boolean): void {
    const root = doc.documentElement;
    if (!root) return;

    if (blurEnabled && blurRevealMode === 'hover-reveal') {
      root.setAttribute(BLUR_REVEAL_ATTR, 'hover');
    } else {
      root.removeAttribute(BLUR_REVEAL_ATTR);
    }
  }

  function apply(
    modifiers: VisualModifiers,
    applyOptions?: { blurRevealMode?: BlurRevealMode },
  ): void {
    if (applyOptions?.blurRevealMode) {
      blurRevealMode = applyOptions.blurRevealMode;
    }

    ensureStyleElement();
    syncBlurRevealAttr(modifiers.blurThumbnails);

    const wasEnabled = stopAutoplayEnabled;
    stopAutoplayEnabled = modifiers.stopAutoplay;

    // Capture original video attributes (autoplay/loop/preload) BEFORE mediaGuard mutates them.
    if (modifiers.stopAutoplay && doc.documentElement) {
      enforceOnRoots([doc.documentElement]);
    }
    mediaGuard?.setStopAutoplay(modifiers.stopAutoplay);
    if (!modifiers.stopAutoplay && wasEnabled) {
      restoreAllVideos();
    }
  }

  const handlePointerDown = (): void => {
    lastPointerDownAt = Date.now();
  };

  const handleMediaReady = (event: Event): void => {
    if (!stopAutoplayEnabled) return;
    if (isVideoElement(event.target, doc)) {
      suppressAutoplayOnVideo(event.target);
    }
  };

  const handleMouseOver = (event: Event): void => {
    if (!stopAutoplayEnabled) return;
    if (isVideoElement(event.target, doc)) {
      suppressAutoplayOnVideo(event.target);
    }
  };

  function start(): void {
    if (started) return;
    started = true;
    ensureStyleElement();
    doc.addEventListener('pointerdown', handlePointerDown, {
      capture: true,
      passive: true,
    });
    doc.addEventListener('loadeddata', handleMediaReady, { capture: true });
    doc.addEventListener('canplay', handleMediaReady, { capture: true });
    doc.addEventListener('mouseover', handleMouseOver, {
      capture: true,
      passive: true,
    });
  }

  function stop(): void {
    if (!started) return;
    started = false;
    doc.removeEventListener('pointerdown', handlePointerDown, { capture: true });
    doc.removeEventListener('loadeddata', handleMediaReady, { capture: true });
    doc.removeEventListener('canplay', handleMediaReady, { capture: true });
    doc.removeEventListener('mouseover', handleMouseOver, { capture: true });
  }

  function destroy(): void {
    stop();
    stopAutoplayEnabled = false;
    restoreAllVideos();
    doc.documentElement?.removeAttribute(BLUR_REVEAL_ATTR);
    doc.getElementById(VISUAL_MODIFIER_STYLES_ID)?.remove();
  }

  return {
    start,
    stop,
    apply,
    enforceOnRoots,
    restoreAllVideos,
    isStopAutoplayEnabled: () => stopAutoplayEnabled,
    destroy,
  };
}

export type VisualModifiersController = ReturnType<
  typeof createVisualModifiersController
>;
