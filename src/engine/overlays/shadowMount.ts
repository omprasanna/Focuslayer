import { createRoot, type Root } from 'react-dom/client';
import type { ReactNode } from 'react';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import {
  mountShadowElementUi,
  type MountedShadowUi,
} from './shadowElement.ts';

export {
  INTENTIONALITY_HOST_NAME,
  LIMIT_OVERLAY_HOST_NAME,
  SITE_BLOCKED_OVERLAY_HOST_NAME,
  mountShadowElementUi,
  type MountShadowElementOptions,
  type MountedShadowUi,
} from './shadowElement.ts';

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
