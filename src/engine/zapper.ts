import { browser } from 'wxt/browser';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import type { StorageStore } from '../storage/store.ts';
import type {
  ContentType,
  ZappedElement,
  ZappedPlatform,
} from '../types/index.ts';
import { STORAGE_KEYS } from '../types/storage.ts';
import { clearCountedByRule, markElementCounted } from './counting.ts';
import type { MediaGuard } from './mediaGuard.ts';
import {
  INTENTIONALITY_HOST_NAME,
  LIMIT_OVERLAY_HOST_NAME,
  SITE_BLOCKED_OVERLAY_HOST_NAME,
  mountShadowElementUi,
  type MountedShadowUi,
} from './overlays/shadowElement.ts';

export const ZAPPED_STYLES_ID = 'focuslayer-zapped-elements';
export const ZAPPER_RULE_KEY = 'zapped_element';
export const ZAPPER_HOST_NAME = 'focuslayer-zapper-ui';

const OWN_OVERLAY_HOSTS = new Set<string>([
  ZAPPER_HOST_NAME,
  INTENTIONALITY_HOST_NAME,
  LIMIT_OVERLAY_HOST_NAME,
  SITE_BLOCKED_OVERLAY_HOST_NAME,
]);

const STABLE_ATTRS = [
  'data-testid',
  'data-e2e',
  'data-pagelet',
  'aria-label',
  'role',
] as const;

const STATE_CLASSES = new Set([
  'active',
  'selected',
  'open',
  'closed',
  'hover',
  'hovered',
  'focus',
  'focused',
  'visible',
  'hidden',
  'disabled',
  'enabled',
  'loading',
  'checked',
]);

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function escapeCssIdent(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

function escapeCssAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function isGeneratedId(id: string): boolean {
  if (!id || id.length > 48) return true;
  if (id.includes(':')) return true;
  if (/^(radix|headlessui|ember|react|mount_0_0|__next|yui)[-_]/i.test(id)) {
    return true;
  }
  if (/\d{4,}$/.test(id)) return true;
  if (/^[a-f0-9]{12,}$/i.test(id)) return true;
  if (/^[a-z]{1,3}\d+[a-z0-9]{5,}$/i.test(id)) return true;
  return false;
}

function isStableClass(cls: string): boolean {
  if (!cls || cls.length < 2 || cls.length > 40) return false;
  if (cls.startsWith('fl-') || cls.startsWith('focuslayer-')) return false;
  if (cls.startsWith('is-') || cls.startsWith('has-') || STATE_CLASSES.has(cls)) {
    return false;
  }
  // Skip Tailwind arbitrary/escaped utilities and responsive prefixes
  if (/[:[\]/!]/.test(cls)) return false;
  // Skip CSS-in-JS / hashed atomic classes
  if (/^(css|sc|emotion|styled)-[a-z0-9]{5,}$/i.test(cls)) return false;
  if (/^x[a-z0-9]{6,}$/.test(cls)) return false;
  if (/__[a-zA-Z0-9]{5,}$/.test(cls)) return false;
  if (/^[a-z0-9_-]*[a-f0-9]{8,}$/i.test(cls)) return false;
  return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(cls);
}

function isUniqueMatch(doc: Document, selector: string, target: Element): boolean {
  try {
    const matches = doc.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === target;
  } catch {
    return false;
  }
}

function matchesTarget(doc: Document, selector: string, target: Element): boolean {
  try {
    return target.matches(selector) && doc.querySelectorAll(selector).length > 0;
  } catch {
    return false;
  }
}

function getElementSimpleSelector(el: Element): string {
  const tag = el.tagName.toLowerCase();

  if (el.id && !isGeneratedId(el.id)) {
    return `#${escapeCssIdent(el.id)}`;
  }

  for (const attr of STABLE_ATTRS) {
    const value = el.getAttribute(attr);
    if (!value || value.length > 60) continue;
    if (attr === 'aria-label' && /\d{2,}/.test(value)) continue;
    return `${tag}[${attr}="${escapeCssAttrValue(value)}"]`;
  }

  if (tag.includes('-')) {
    return tag;
  }

  const stableClasses: string[] = [];
  for (const cls of el.classList) {
    if (isStableClass(cls)) {
      stableClasses.push(`.${escapeCssIdent(cls)}`);
      if (stableClasses.length === 2) break;
    }
  }

  if (stableClasses.length > 0) {
    return `${tag}${stableClasses.join('')}`;
  }

  return tag;
}

function getNthOfTypeSegment(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const parent = el.parentElement;
  if (!parent) return tag;

  let sameTagCount = 0;
  let index = 0;
  for (const child of parent.children) {
    if (child.tagName === el.tagName) {
      sameTagCount += 1;
      if (child === el) {
        index = sameTagCount;
      }
    }
  }

  if (sameTagCount <= 1) return tag;
  return `${tag}:nth-of-type(${index})`;
}

/**
 * Generates a resilient, concise CSS selector for an element clicked in
 * Element Zapper mode, preferring stable IDs and semantic attributes over
 * fragile generated hashes.
 */
export function generateResilientSelector(
  element: Element,
  rootDoc?: Document,
): string {
  const doc = rootDoc ?? element.ownerDocument;
  const tag = element.tagName.toLowerCase();

  // 1. Stable unique ID
  if (element.id && !isGeneratedId(element.id)) {
    const idSelector = `#${escapeCssIdent(element.id)}`;
    if (isUniqueMatch(doc, idSelector, element)) {
      return idSelector;
    }
  }

  // 2. Semantic/stable attributes
  for (const attr of STABLE_ATTRS) {
    const value = element.getAttribute(attr);
    if (!value || value.length > 60) continue;
    const attrSelector = `${tag}[${attr}="${escapeCssAttrValue(value)}"]`;
    if (isUniqueMatch(doc, attrSelector, element)) {
      return attrSelector;
    }
  }

  // 3. Custom element tag or stable classes
  const simple = getElementSimpleSelector(element);
  if (simple !== tag && isUniqueMatch(doc, simple, element)) {
    return simple;
  }

  // 4. Ancestor chain up to depth 4
  const chain: string[] = [];
  let cursor: Element | null = element;
  for (let depth = 0; depth < 4 && cursor; depth += 1) {
    const currentTag = cursor.tagName.toLowerCase();
    if (currentTag === 'html' || currentTag === 'body') break;

    const segSimple = getElementSimpleSelector(cursor);
    if (segSimple.startsWith('#')) {
      chain.unshift(segSimple);
      const candidate = chain.join(' > ');
      if (isUniqueMatch(doc, candidate, element)) {
        return candidate;
      }
      break;
    }

    const withSimple = [segSimple, ...chain].join(' > ');
    if (isUniqueMatch(doc, withSimple, element)) {
      return withSimple;
    }

    const nthSeg = getNthOfTypeSegment(cursor);
    const segment = segSimple !== currentTag && depth === 0 ? segSimple : nthSeg;
    chain.unshift(segment);

    const candidate = chain.join(' > ');
    if (isUniqueMatch(doc, candidate, element)) {
      return candidate;
    }

    cursor = cursor.parentElement;
  }

  const finalCandidate = chain.join(' > ');
  if (finalCandidate && matchesTarget(doc, finalCandidate, element)) {
    return finalCandidate;
  }

  return getNthOfTypeSegment(element);
}

function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^www\./, '');
}

function getMatchingZappedEntries(
  zapped: readonly ZappedElement[],
  platform: ZappedPlatform,
  hostname: string,
): ZappedElement[] {
  const host = hostname.trim().toLowerCase();
  const bareHost = normalizeHostname(host);

  return zapped.filter((entry) => {
    if (
      !entry.enabled ||
      (entry.platform !== platform && entry.platform !== 'web')
    ) {
      return false;
    }
    const entryHost = entry.hostname.trim().toLowerCase();
    const bareEntry = normalizeHostname(entryHost);
    return (
      entryHost === host ||
      bareEntry === bareHost ||
      host.endsWith(`.${bareEntry}`)
    );
  });
}

function getStyleParent(doc: Document): Element | null {
  return doc.head ?? doc.documentElement ?? null;
}

export interface ApplyZappedOptions {
  platform: ZappedPlatform;
  hostname: string;
  zapped: readonly ZappedElement[];
  doc?: Document;
  mediaGuard?: Pick<MediaGuard, 'silenceMediaInContainer'>;
  recordHidden?: (contentType: ContentType, count?: number) => void;
}

/**
 * Injects or removes the `<style id="focuslayer-zapped-elements">` sheet for
 * persisted zapped selectors on the active domain, silences hidden media, and
 * emits `zapped` analytics counts once per matched element.
 */
export function applyZappedElements(options: ApplyZappedOptions): number {
  const doc = options.doc ?? document;
  const entries = getMatchingZappedEntries(
    options.zapped,
    options.platform,
    options.hostname,
  );

  const validSelectors: string[] = [];
  let newlyHidden = 0;

  for (const entry of entries) {
    const selector = entry.cssSelector.trim();
    if (!selector) continue;

    let matched: NodeListOf<Element>;
    try {
      matched = doc.querySelectorAll(selector);
    } catch {
      continue;
    }

    validSelectors.push(selector);
    for (const el of matched) {
      options.mediaGuard?.silenceMediaInContainer(el);
      if (markElementCounted(el, ZAPPER_RULE_KEY)) {
        newlyHidden += 1;
      }
    }
  }

  const existing = doc.getElementById(ZAPPED_STYLES_ID);
  if (validSelectors.length === 0) {
    existing?.remove();
    return newlyHidden;
  }

  const cssText = `${validSelectors.join(',\n')} {\n  display: none !important;\n}`;
  if (existing && existing.tagName === 'STYLE') {
    if (existing.textContent !== cssText) {
      existing.textContent = cssText;
    }
  } else {
    const styleEl = doc.createElement('style');
    styleEl.id = ZAPPED_STYLES_ID;
    styleEl.textContent = cssText;
    getStyleParent(doc)?.appendChild(styleEl);
  }

  if (newlyHidden > 0) {
    options.recordHidden?.('zapped', newlyHidden);
  }

  return newlyHidden;
}

export function clearZappedStyles(doc: Document = document): void {
  const prevTimer = activeHighlightTimers.get(doc);
  if (prevTimer !== undefined) {
    clearTimeout(prevTimer);
    activeHighlightTimers.delete(doc);
  }
  doc.getElementById(ZAPPER_TEST_HIGHLIGHT_STYLE_ID)?.remove();
  doc.getElementById(ZAPPED_STYLES_ID)?.remove();
  clearCountedByRule(ZAPPER_RULE_KEY, doc);
}

export const ZAPPER_TEST_HIGHLIGHT_STYLE_ID = 'focuslayer-zapper-test-highlight';

export interface HighlightSelectorResult {
  valid: boolean;
  matchedCount: number;
  error?: string;
}

const activeHighlightTimers = new WeakMap<
  Document,
  ReturnType<typeof setTimeout>
>();

/**
 * Validates `cssSelector` against `doc`, scrolls the first match into view,
 * and temporarily outlines all matches with a crisp emerald highlight overlay
 * so users can test zapped rules from the Options inspector.
 */
export function highlightSelectorTemporarily(
  cssSelector: string,
  doc: Document = document,
  durationMs: number = 2500,
): HighlightSelectorResult {
  const selector = cssSelector.trim();
  if (!selector) {
    return { valid: false, matchedCount: 0, error: 'Selector is empty.' };
  }

  let matched: NodeListOf<Element>;
  try {
    matched = doc.querySelectorAll(selector);
  } catch (err) {
    return {
      valid: false,
      matchedCount: 0,
      error: err instanceof Error ? err.message : 'Invalid CSS selector syntax.',
    };
  }

  const prevTimer = activeHighlightTimers.get(doc);
  if (prevTimer !== undefined) {
    clearTimeout(prevTimer);
    activeHighlightTimers.delete(doc);
  }
  doc.getElementById(ZAPPER_TEST_HIGHLIGHT_STYLE_ID)?.remove();

  if (matched.length === 0) {
    return { valid: true, matchedCount: 0 };
  }

  const styleEl = doc.createElement('style');
  styleEl.id = ZAPPER_TEST_HIGHLIGHT_STYLE_ID;
  styleEl.textContent = `${selector} {\n  display: revert !important;\n  outline: 2px solid #10b981 !important;\n  outline-offset: 2px !important;\n  box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.22) !important;\n}`;
  getStyleParent(doc)?.appendChild(styleEl);

  const first = matched[0];
  if (first && typeof first.scrollIntoView === 'function') {
    try {
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch {
      // Ignore in test environments lacking scrollIntoView options support.
    }
  }

  const timer = setTimeout(() => {
    doc.getElementById(ZAPPER_TEST_HIGHLIGHT_STYLE_ID)?.remove();
    activeHighlightTimers.delete(doc);
  }, durationMs);
  activeHighlightTimers.set(doc, timer);

  return { valid: true, matchedCount: matched.length };
}

function isOwnOverlayEvent(event: Event): boolean {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  for (const node of path) {
    if (
      node &&
      typeof node === 'object' &&
      'tagName' in node &&
      typeof node.tagName === 'string' &&
      OWN_OVERLAY_HOSTS.has(node.tagName.toLowerCase())
    ) {
      return true;
    }
  }
  const target = event.target;
  if (
    target &&
    typeof target === 'object' &&
    'tagName' in target &&
    typeof target.tagName === 'string' &&
    OWN_OVERLAY_HOSTS.has(target.tagName.toLowerCase())
  ) {
    return true;
  }
  return false;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target && typeof target === 'object')) return false;
  if ('isContentEditable' in target && target.isContentEditable === true) {
    return true;
  }
  if ('tagName' in target && typeof target.tagName === 'string') {
    return EDITABLE_TAGS.has(target.tagName.toUpperCase());
  }
  return false;
}

function isZappableElement(el: Element, doc: Document): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'html' || tag === 'body' || tag === 'head') return false;
  if (OWN_OVERLAY_HOSTS.has(tag)) return false;
  if (el === doc.documentElement || el === doc.body) return false;
  return true;
}

function truncateLabel(selector: string, el: Element): string {
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria && aria.length <= 40) return aria;
  const tag = el.tagName.toLowerCase();
  const compact = selector.length > 36 ? `${selector.slice(0, 35)}…` : selector;
  return `${tag} (${compact})`;
}

export type ZapperStorageLike = Pick<
  StorageStore,
  'getZappedElements' | 'saveZappedElements' | 'addZappedElement'
>;

function generateZappedId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `zap-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createDirectZappedStorage(): ZapperStorageLike {
  async function getZappedElements(): Promise<ZappedElement[]> {
    const raw = await browser.storage.local.get(STORAGE_KEYS.ZAPPED);
    const list = raw[STORAGE_KEYS.ZAPPED];
    return Array.isArray(list) ? (list as ZappedElement[]) : [];
  }

  async function saveZappedElements(
    entries: ZappedElement[],
  ): Promise<ZappedElement[]> {
    await browser.storage.local.set({ [STORAGE_KEYS.ZAPPED]: entries });
    return entries;
  }

  async function addZappedElement(input: {
    platform: ZappedPlatform;
    hostname: string;
    cssSelector: string;
    label: string;
  }): Promise<ZappedElement> {
    const entry: ZappedElement = {
      id: generateZappedId(),
      platform: input.platform,
      hostname: input.hostname,
      cssSelector: input.cssSelector,
      label: input.label,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    const list = await getZappedElements();
    list.push(entry);
    await saveZappedElements(list);
    return entry;
  }

  return {
    getZappedElements,
    saveZappedElements,
    addZappedElement,
  };
}

export interface ElementZapperOptions {
  platform: ZappedPlatform;
  hostname?: string;
  doc?: Document;
  win?: Window;
  ctx?: ContentScriptContext;
  storageStore?: ZapperStorageLike;
  mediaGuard?: Pick<MediaGuard, 'silenceMediaInContainer'>;
  recordHidden?: (contentType: ContentType, count?: number) => void;
  getZapped?: () => readonly ZappedElement[];
  onZappedChange?: (entries: ZappedElement[]) => void;
}

/**
 * Interactive click-to-hide Element Zapper with Shadow DOM highlight box and
 * floating bottom-center HUD pill (`Zapper Active`, live selector, `Undo (N)`,
 * `ESC Exit`). Supports `Alt+Shift+Z` toggle shortcut and immediate undo.
 */
export function createElementZapper(options: ElementZapperOptions) {
  const doc = options.doc ?? document;
  const win = options.win ?? window;
  const store = options.storageStore ?? createDirectZappedStorage();
  const getHostname = () => options.hostname ?? win.location.hostname;

  let active = false;
  let shortcutBound = false;
  let hoveredElement: Element | null = null;
  let hoveredSelector = '';
  let mountedUi: MountedShadowUi | null = null;
  let highlightBox: HTMLDivElement | null = null;
  let selectorPill: HTMLElement | null = null;
  let undoBtn: HTMLButtonElement | null = null;
  let sessionStack: ZappedElement[] = [];
  let localZappedCache: ZappedElement[] = [];
  let pendingOptimistic: ZappedElement[] = [];

  function currentZappedList(): readonly ZappedElement[] {
    return options.getZapped ? options.getZapped() : localZappedCache;
  }

  function effectiveZappedList(): ZappedElement[] {
    const base = currentZappedList();
    if (pendingOptimistic.length === 0) return [...base];
    const baseIds = new Set(base.map((entry) => entry.id));
    return [
      ...base,
      ...pendingOptimistic.filter((entry) => !baseIds.has(entry.id)),
    ];
  }

  function updateHud(): void {
    if (selectorPill) {
      selectorPill.textContent = hoveredSelector || 'Hover an element…';
    }
    if (undoBtn) {
      const count = sessionStack.length;
      undoBtn.textContent = count > 0 ? `Undo (${count})` : 'Undo';
      undoBtn.disabled = count === 0;
      undoBtn.style.opacity = count === 0 ? '0.45' : '1';
      undoBtn.style.cursor = count === 0 ? 'not-allowed' : 'pointer';
    }
  }

  function positionHighlight(el: Element | null): void {
    if (!highlightBox) return;
    if (!el || !isZappableElement(el, doc)) {
      highlightBox.style.display = 'none';
      return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      highlightBox.style.display = 'none';
      return;
    }

    highlightBox.style.display = 'block';
    highlightBox.style.top = `${Math.max(0, rect.top)}px`;
    highlightBox.style.left = `${Math.max(0, rect.left)}px`;
    highlightBox.style.width = `${rect.width}px`;
    highlightBox.style.height = `${rect.height}px`;
  }

  async function persistZappedEntry(
    cssSelector: string,
    label: string,
  ): Promise<ZappedElement> {
    const hostname = getHostname();
    try {
      const res = (await browser.runtime.sendMessage({
        kind: 'FL_REQUEST',
        type: 'SAVE_ZAPPED_ELEMENT',
        payload: {
          platform: options.platform,
          hostname,
          cssSelector,
          label,
        },
      })) as { ok?: boolean; data?: ZappedElement } | undefined;
      if (res?.ok && res.data) {
        return res.data;
      }
    } catch {
      // Fall back to direct storage.local write when background handler is absent.
    }
    return store.addZappedElement({
      platform: options.platform,
      hostname,
      cssSelector,
      label,
    });
  }

  async function undoLastZap(): Promise<void> {
    const last = sessionStack.pop();
    if (!last) return;
    updateHud();

    try {
      const existing = await store.getZappedElements();
      const filtered = existing.filter((entry) => entry.id !== last.id);
      await store.saveZappedElements(filtered);
      localZappedCache = filtered;
      applyZappedElements({
        platform: options.platform,
        hostname: getHostname(),
        zapped: filtered,
        doc,
        mediaGuard: options.mediaGuard,
      });
      options.onZappedChange?.(filtered);
    } catch {
      // Re-push on unexpected storage failure so user can retry.
      sessionStack.push(last);
    }
    updateHud();
  }

  const handlePointerMove = (event: Event): void => {
    if (!active) return;
    if (isOwnOverlayEvent(event)) {
      hoveredElement = null;
      positionHighlight(null);
      return;
    }

    const mouseEvent = event as MouseEvent;
    const rawTarget = doc.elementFromPoint?.(
      mouseEvent.clientX,
      mouseEvent.clientY,
    ) ?? (event.target as Element | null);

    if (!rawTarget || !(rawTarget instanceof Element) || !isZappableElement(rawTarget, doc)) {
      hoveredElement = null;
      hoveredSelector = '';
      positionHighlight(null);
      updateHud();
      return;
    }

    if (rawTarget !== hoveredElement) {
      hoveredElement = rawTarget;
      hoveredSelector = generateResilientSelector(rawTarget, doc);
      positionHighlight(rawTarget);
      updateHud();
    }
  };

  const handleScrollOrResize = (): void => {
    if (!active || !hoveredElement) return;
    positionHighlight(hoveredElement);
  };

  const handlePointerDownCapture = (event: Event): void => {
    if (!active) return;
    if (isOwnOverlayEvent(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
  };

  const handleClickCapture = (event: Event): void => {
    if (!active) return;
    if (isOwnOverlayEvent(event)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();

    const target = event.target;
    if (!(target && typeof target === 'object' && 'tagName' in target)) return;
    const el = target as Element;
    if (!isZappableElement(el, doc)) return;

    const cssSelector = generateResilientSelector(el, doc);
    const label = truncateLabel(cssSelector, el);

    // Immediately hide clicked element while persisting asynchronously
    const optimistic: ZappedElement = {
      id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      platform: options.platform,
      hostname: getHostname(),
      cssSelector,
      label,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    pendingOptimistic.push(optimistic);
    const previewList = effectiveZappedList();
    localZappedCache = previewList;
    applyZappedElements({
      platform: options.platform,
      hostname: getHostname(),
      zapped: previewList,
      doc,
      mediaGuard: options.mediaGuard,
      recordHidden: options.recordHidden,
    });
    positionHighlight(null);
    hoveredElement = null;

    void (async () => {
      try {
        const saved = await persistZappedEntry(cssSelector, label);
        sessionStack.push(saved);
        pendingOptimistic = pendingOptimistic.filter(
          (e) => e.id !== optimistic.id,
        );
        const persisted = [
          ...currentZappedList().filter(
            (e) => e.id !== optimistic.id && e.id !== saved.id,
          ),
          saved,
        ];
        options.onZappedChange?.(persisted);
        const merged = effectiveZappedList();
        const mergedIds = new Set(merged.map((e) => e.id));
        const finalPreview = mergedIds.has(saved.id)
          ? merged
          : [...merged, saved];
        localZappedCache = finalPreview;
        applyZappedElements({
          platform: options.platform,
          hostname: getHostname(),
          zapped: finalPreview,
          doc,
          mediaGuard: options.mediaGuard,
        });
      } catch {
        pendingOptimistic = pendingOptimistic.filter(
          (e) => e.id !== optimistic.id,
        );
        const reverted = effectiveZappedList().filter(
          (e) => e.id !== optimistic.id,
        );
        localZappedCache = reverted;
        applyZappedElements({
          platform: options.platform,
          hostname: getHostname(),
          zapped: reverted,
          doc,
          mediaGuard: options.mediaGuard,
        });
      }
      updateHud();
    })();
  };

  const handleKeydownCapture = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (active && keyEvent.key === 'Escape') {
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      deactivate();
      return;
    }

    if (
      keyEvent.altKey &&
      keyEvent.shiftKey &&
      (keyEvent.key === 'Z' || keyEvent.key === 'z') &&
      !isEditableElement(event.target)
    ) {
      keyEvent.preventDefault();
      toggle();
    }
  };

  function buildHudDom(container: HTMLElement): () => void {
    const overlay = doc.createElement('div');
    overlay.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;';

    const box = doc.createElement('div');
    box.setAttribute('data-fl-zapper-highlight', 'true');
    box.style.cssText =
      'position:fixed;display:none;pointer-events:none;border:2px solid #10b981;background:rgba(16,185,129,0.14);border-radius:4px;box-sizing:border-box;transition:all 40ms ease-out;';
    highlightBox = box;

    const hud = doc.createElement('div');
    hud.setAttribute('role', 'toolbar');
    hud.setAttribute('aria-label', 'FocusLayer Element Zapper');
    hud.style.cssText =
      'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);pointer-events:auto;display:flex;align-items:center;gap:10px;padding:8px 14px;border-radius:9999px;background:#111113;border:1px solid #27272a;box-shadow:0 16px 40px rgba(0,0,0,0.55);color:#f4f4f5;font-size:12px;line-height:1;white-space:nowrap;';

    // Crosshair indicator + title (built with DOM APIs for Trusted Types CSP)
    const badge = doc.createElement('div');
    badge.style.cssText =
      'display:flex;align-items:center;gap:6px;font-weight:600;color:#f4f4f5;';
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(svgNs, 'svg');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', '#10b981');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const circle = doc.createElementNS(svgNs, 'circle');
    circle.setAttribute('cx', '12');
    circle.setAttribute('cy', '12');
    circle.setAttribute('r', '10');
    svg.appendChild(circle);
    for (const [x1, x2, y1, y2] of [
      ['22', '18', '12', '12'],
      ['6', '2', '12', '12'],
      ['12', '12', '6', '2'],
      ['12', '12', '22', '18'],
    ] as const) {
      const line = doc.createElementNS(svgNs, 'line');
      line.setAttribute('x1', x1);
      line.setAttribute('x2', x2);
      line.setAttribute('y1', y1);
      line.setAttribute('y2', y2);
      svg.appendChild(line);
    }
    const badgeLabel = doc.createElement('span');
    badgeLabel.textContent = 'Zapper Active';
    badge.append(svg, badgeLabel);

    const code = doc.createElement('code');
    code.setAttribute('data-fl-zapper-selector', 'true');
    code.style.cssText =
      'max-width:220px;overflow:hidden;text-overflow:ellipsis;padding:4px 8px;border-radius:6px;background:#18181b;border:1px solid #27272a;color:#34d399;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;';
    code.textContent = 'Hover an element…';
    selectorPill = code;

    const hint = doc.createElement('span');
    hint.style.cssText = 'color:#a1a1aa;font-size:11px;';
    hint.textContent = 'Click to hide';

    const undo = doc.createElement('button');
    undo.type = 'button';
    undo.setAttribute('data-fl-zapper-undo', 'true');
    undo.style.cssText =
      'padding:5px 10px;border-radius:9999px;border:1px solid #27272a;background:#18181b;color:#f4f4f5;font-size:11px;font-weight:500;';
    undo.textContent = 'Undo';
    undo.disabled = true;
    const onUndoClick = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      void undoLastZap();
    };
    undo.addEventListener('click', onUndoClick);
    undoBtn = undo;

    const exit = doc.createElement('button');
    exit.type = 'button';
    exit.setAttribute('data-fl-zapper-exit', 'true');
    exit.style.cssText =
      'display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:9999px;border:1px solid #3f3f46;background:#27272a;color:#f4f4f5;font-size:11px;font-weight:500;cursor:pointer;';
    const exitKbd = doc.createElement('kbd');
    exitKbd.style.cssText =
      'padding:1px 4px;border-radius:3px;background:#18181b;border:1px solid #3f3f46;font-size:10px;font-family:inherit;color:#d4d4d8;';
    exitKbd.textContent = 'ESC';
    const exitLabel = doc.createElement('span');
    exitLabel.textContent = 'Exit';
    exit.append(exitKbd, exitLabel);
    const onExitClick = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      deactivate();
    };
    exit.addEventListener('click', onExitClick);

    hud.append(badge, code, hint, undo, exit);
    overlay.append(box, hud);
    container.appendChild(overlay);
    updateHud();

    return () => {
      undo.removeEventListener('click', onUndoClick);
      exit.removeEventListener('click', onExitClick);
      highlightBox = null;
      selectorPill = null;
      undoBtn = null;
      overlay.remove();
    };
  }

  function activate(): void {
    if (active) return;
    active = true;
    hoveredElement = null;
    hoveredSelector = '';
    sessionStack = [];

    mountedUi = mountShadowElementUi({
      name: ZAPPER_HOST_NAME,
      doc,
      ctx: options.ctx,
      render: buildHudDom,
    });

    doc.addEventListener('pointermove', handlePointerMove, {
      capture: true,
      passive: true,
    });
    doc.addEventListener('pointerdown', handlePointerDownCapture, {
      capture: true,
    });
    doc.addEventListener('mousedown', handlePointerDownCapture, {
      capture: true,
    });
    doc.addEventListener('click', handleClickCapture, { capture: true });
    win.addEventListener('scroll', handleScrollOrResize, { passive: true });
    win.addEventListener('resize', handleScrollOrResize, { passive: true });
  }

  function deactivate(): void {
    if (!active) return;
    active = false;
    hoveredElement = null;
    hoveredSelector = '';

    doc.removeEventListener('pointermove', handlePointerMove, { capture: true });
    doc.removeEventListener('pointerdown', handlePointerDownCapture, {
      capture: true,
    });
    doc.removeEventListener('mousedown', handlePointerDownCapture, {
      capture: true,
    });
    doc.removeEventListener('click', handleClickCapture, { capture: true });
    win.removeEventListener('scroll', handleScrollOrResize);
    win.removeEventListener('resize', handleScrollOrResize);

    mountedUi?.remove();
    mountedUi = null;
  }

  function toggle(): boolean {
    if (active) {
      deactivate();
    } else {
      activate();
    }
    return active;
  }

  function startShortcutListener(): void {
    if (shortcutBound) return;
    shortcutBound = true;
    doc.addEventListener('keydown', handleKeydownCapture, { capture: true });
  }

  function stopShortcutListener(): void {
    if (!shortcutBound) return;
    shortcutBound = false;
    doc.removeEventListener('keydown', handleKeydownCapture, { capture: true });
  }

  function destroy(): void {
    deactivate();
    stopShortcutListener();
  }

  return {
    activate,
    deactivate,
    toggle,
    isActive: () => active,
    startShortcutListener,
    stopShortcutListener,
    undoLastZap,
    destroy,
  };
}

export type ElementZapper = ReturnType<typeof createElementZapper>;
