import { createRoot, type Root } from 'react-dom/client';
import type { ReactNode } from 'react';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';

export const INTENTIONALITY_HOST_NAME = 'focuslayer-intentionality-overlay';
export const LIMIT_OVERLAY_HOST_NAME = 'focuslayer-limit-overlay';
export const SITE_BLOCKED_OVERLAY_HOST_NAME = 'focuslayer-site-blocked-overlay';

export interface MountedShadowUi {
  remove: () => void;
  getShadowRoot: () => ShadowRoot | null;
}

function waitForBody(doc: Document, onReady: () => void): () => void {
  if (doc.body) {
    onReady();
    return () => {};
  }
  const handler = () => {
    if (doc.body) {
      doc.removeEventListener('DOMContentLoaded', handler);
      onReady();
    }
  };
  doc.addEventListener('DOMContentLoaded', handler);
  return () => {
    doc.removeEventListener('DOMContentLoaded', handler);
  };
}

export interface MountShadowElementOptions {
  name: string;
  doc?: Document;
  ctx?: ContentScriptContext;
  zIndex?: number;
  render: (container: HTMLElement, shadow: ShadowRoot) => (() => void) | void;
}

/**
 * Mounts an imperative DOM tree inside an isolated Shadow Root using WXT's
 * `createShadowRootUi` when a `ContentScriptContext` is provided (so Tailwind
 * CSS emitted by `cssInjectionMode: 'ui'` is injected inside the Shadow Root),
 * or falls back to a native open Shadow Root when `ctx` is omitted (tests).
 */
export function mountShadowElementUi(
  options: MountShadowElementOptions,
): MountedShadowUi {
  const doc = options.doc ?? document;
  const zIndex = options.zIndex ?? 2147483647;
  let removed = false;
  let cancelBodyWait: (() => void) | null = null;
  let cleanupRender: (() => void) | null = null;
  let wxtRemove: (() => void) | null = null;
  let fallbackHost: HTMLElement | null = null;
  let activeShadow: ShadowRoot | null = null;

  const mountFallback = () => {
    if (removed || !doc.body) return;
    const host = doc.createElement(options.name);
    host.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:${zIndex};`;
    const shadow = host.attachShadow({ mode: 'open' });
    const container = doc.createElement('div');
    shadow.appendChild(container);
    doc.body.appendChild(host);
    fallbackHost = host;
    activeShadow = shadow;
    const maybeCleanup = options.render(container, shadow);
    if (typeof maybeCleanup === 'function') {
      cleanupRender = maybeCleanup;
    }
  };

  if (options.ctx) {
    const ctx = options.ctx;
    cancelBodyWait = waitForBody(doc, () => {
      if (removed) return;
      void (async () => {
        try {
          const ui = await createShadowRootUi(ctx, {
            name: options.name,
            position: 'overlay',
            zIndex,
            anchor: 'body',
            isolateEvents: true,
            onMount(uiContainer, shadow) {
              activeShadow = shadow;
              const maybeCleanup = options.render(uiContainer, shadow);
              return typeof maybeCleanup === 'function'
                ? maybeCleanup
                : undefined;
            },
            onRemove(cleanup) {
              cleanup?.();
            },
          });
          if (removed) {
            ui.remove();
            return;
          }
          wxtRemove = () => ui.remove();
          ui.mount();
        } catch {
          // Safe fallback if WXT context was invalidated during async setup
          if (!removed) {
            mountFallback();
          }
        }
      })();
    });
  } else {
    cancelBodyWait = waitForBody(doc, mountFallback);
  }

  return {
    remove() {
      if (removed) return;
      removed = true;
      cancelBodyWait?.();
      cancelBodyWait = null;
      if (wxtRemove) {
        wxtRemove();
        wxtRemove = null;
      } else {
        cleanupRender?.();
        cleanupRender = null;
        fallbackHost?.remove();
        fallbackHost = null;
      }
      activeShadow = null;
    },
    getShadowRoot: () => activeShadow,
  };
}

export interface MountShadowReactOptions {
  name: string;
  doc?: Document;
  ctx?: ContentScriptContext;
  zIndex?: number;
  element: ReactNode;
}

export interface MountedShadowReactUi extends MountedShadowUi {
  update: (element: ReactNode) => void;
}

/**
 * Mounts a React 19 element inside an isolated Shadow Root UI via WXT
 * `createShadowRootUi` (or open Shadow Root fallback in unit tests).
 */
export function mountShadowReactUi(
  options: MountShadowReactOptions,
): MountedShadowReactUi {
  let root: Root | null = null;
  let currentElement: ReactNode = options.element;
  const mounted = mountShadowElementUi({
    name: options.name,
    doc: options.doc,
    ctx: options.ctx,
    zIndex: options.zIndex,
    render(container) {
      root = createRoot(container);
      root.render(currentElement);
      return () => {
        root?.unmount();
        root = null;
      };
    },
  });
  return {
    ...mounted,
    update(nextElement: ReactNode) {
      currentElement = nextElement;
      root?.render(currentElement);
    },
  };
}
