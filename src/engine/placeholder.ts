import type { ContentType } from '../types/index.ts';
import type { MediaGuard } from './mediaGuard.ts';

export const PLACEHOLDER_HOST_ATTR = 'data-fl-placeholder-host';
export const PLACEHOLDER_RULE_ATTR = 'data-fl-placeholder-rule';
export const PLACEHOLDER_TYPE_ATTR = 'data-fl-placeholder-type';
export const PLACEHOLDER_BANNER_ATTR = 'data-fl-placeholder-banner';
export const HIDDEN_CONTENT_ATTR = 'data-fl-hidden-content';
const PREV_MIN_HEIGHT_ATTR = 'data-fl-prev-min-height';

export interface PlaceholderOptions {
  ruleKey: string;
  contentType: ContentType;
  label?: string;
  collapsedHeightPx?: number;
  mediaGuard?: Pick<
    MediaGuard,
    'silenceMediaInContainer' | 'releaseMediaInContainer'
  >;
}

export function isCollapsedPlaceholder(element: Element): boolean {
  return element.getAttribute(PLACEHOLDER_HOST_ATTR) === 'true';
}

function createBanner(doc: Document, label: string): HTMLDivElement {
  const banner = doc.createElement('div');
  banner.className = 'fl-placeholder-banner';
  banner.setAttribute(PLACEHOLDER_BANNER_ATTR, 'true');
  banner.setAttribute('role', 'note');
  banner.textContent = `Hidden by FocusLayer · ${label}`;
  return banner;
}

/**
 * Replaces a hidden virtualized feed container's visual footprint with a
 * lightweight collapsed banner while keeping all original DOM nodes intact
 * (preventing infinite-scroll height jumps and broken pagination).
 */
export function collapseWithPlaceholder(
  element: HTMLElement,
  options: PlaceholderOptions,
): boolean {
  // Prevent nested placeholder banners when selectors overlap.
  if (element.parentElement?.closest(`[${PLACEHOLDER_HOST_ATTR}="true"]`)) {
    return false;
  }

  const label = options.label ?? options.contentType;

  if (isCollapsedPlaceholder(element)) {
    let hasBanner = false;
    for (const child of element.children) {
      if (child.getAttribute(PLACEHOLDER_BANNER_ATTR) === 'true') {
        hasBanner = true;
      } else if (child.getAttribute(HIDDEN_CONTENT_ATTR) !== 'true') {
        child.setAttribute(HIDDEN_CONTENT_ATTR, 'true');
      }
    }
    if (!hasBanner) {
      element.appendChild(createBanner(element.ownerDocument, label));
    }
    // Re-silence lazily inserted media inside already-collapsed hosts.
    options.mediaGuard?.silenceMediaInContainer(element);
    return false;
  }

  for (const child of element.children) {
    if (child.getAttribute(PLACEHOLDER_BANNER_ATTR) === 'true') continue;
    child.setAttribute(HIDDEN_CONTENT_ATTR, 'true');
  }

  element.setAttribute(PLACEHOLDER_HOST_ATTR, 'true');
  element.setAttribute(PLACEHOLDER_RULE_ATTR, options.ruleKey);
  element.setAttribute(PLACEHOLDER_TYPE_ATTR, options.contentType);

  if (typeof options.collapsedHeightPx === 'number') {
    element.setAttribute(PREV_MIN_HEIGHT_ATTR, element.style.minHeight);
    element.style.minHeight = `${options.collapsedHeightPx}px`;
  }

  element.appendChild(createBanner(element.ownerDocument, label));

  options.mediaGuard?.silenceMediaInContainer(element);
  return true;
}

/**
 * Restores a previously collapsed placeholder container back to its original
 * visible DOM state and releases any guarded media elements inside it.
 */
export function restorePlaceholder(
  element: HTMLElement,
  mediaGuard?: Pick<MediaGuard, 'releaseMediaInContainer'>,
): boolean {
  if (!isCollapsedPlaceholder(element)) return false;

  for (const child of [...element.children]) {
    if (child.getAttribute(PLACEHOLDER_BANNER_ATTR) === 'true') {
      child.remove();
    } else if (child.getAttribute(HIDDEN_CONTENT_ATTR) === 'true') {
      child.removeAttribute(HIDDEN_CONTENT_ATTR);
    }
  }

  if (element.hasAttribute(PREV_MIN_HEIGHT_ATTR)) {
    const prevMinHeight = element.getAttribute(PREV_MIN_HEIGHT_ATTR) ?? '';
    element.style.minHeight = prevMinHeight;
    element.removeAttribute(PREV_MIN_HEIGHT_ATTR);
  }

  element.removeAttribute(PLACEHOLDER_HOST_ATTR);
  element.removeAttribute(PLACEHOLDER_RULE_ATTR);
  element.removeAttribute(PLACEHOLDER_TYPE_ATTR);

  mediaGuard?.releaseMediaInContainer(element);
  return true;
}

export function restorePlaceholdersByRule(
  ruleKey: string,
  root: ParentNode = document,
  mediaGuard?: Pick<MediaGuard, 'releaseMediaInContainer'>,
): number {
  const hosts = root.querySelectorAll(`[${PLACEHOLDER_HOST_ATTR}="true"]`);
  let restored = 0;
  for (const host of hosts) {
    if (host.getAttribute(PLACEHOLDER_RULE_ATTR) !== ruleKey) continue;
    if (restorePlaceholder(host as HTMLElement, mediaGuard)) {
      restored += 1;
    }
  }
  return restored;
}

export function restoreAllPlaceholders(
  root: ParentNode = document,
  mediaGuard?: Pick<MediaGuard, 'releaseMediaInContainer'>,
): number {
  const hosts = root.querySelectorAll(`[${PLACEHOLDER_HOST_ATTR}="true"]`);
  let restored = 0;
  for (const host of hosts) {
    if (restorePlaceholder(host as HTMLElement, mediaGuard)) {
      restored += 1;
    }
  }
  return restored;
}
