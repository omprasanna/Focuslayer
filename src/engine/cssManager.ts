import { GLOBAL_SWITCHES, PLATFORM_SWITCHES } from '../storage/switchRegistry.ts';
import type { EffectiveState, PlatformId } from '../types/index.ts';

export const ENGINE_STYLES_ID = 'focuslayer-engine-styles';
const SESSION_CACHE_PREFIX = '__focuslayer_css_cache__:';

export interface CssCacheSnapshot {
  mode: 'user' | 'creator';
  keys: string[];
}

export interface CssManagerOptions {
  platform: PlatformId;
  siteCss?: string;
  doc?: Document;
  storage?: Storage | null;
}

const BASE_ENGINE_CSS = `
/* Total website block (blank white screen) */
html[data-fl-block-entire-site="true"] {
  background: #ffffff !important;
  overflow: hidden !important;
}

html[data-fl-block-entire-site="true"] body {
  background: #ffffff !important;
  overflow: hidden !important;
}

html[data-fl-block-entire-site="true"] body > :not(focuslayer-limit-overlay):not(focuslayer-site-blocked-overlay) {
  display: none !important;
  visibility: hidden !important;
}

/* Cross-platform visual modifiers */
html[data-fl-global-grayscale-mode] {
  filter: grayscale(100%) !important;
}

html[data-fl-global-blur-thumbnails] [data-fl-blur-target] {
  filter: blur(12px) !important;
  transition: filter 150ms ease;
}

/* Scroll-safe collapsed placeholders */
[data-fl-placeholder-host="true"] {
  contain: layout style;
  min-height: 28px;
}

[data-fl-hidden-content="true"],
[data-fl-placeholder-host="true"] > :not([data-fl-placeholder-banner="true"]) {
  display: none !important;
}

.fl-placeholder-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid rgba(128, 128, 128, 0.25);
  background: rgba(128, 128, 128, 0.08);
  color: rgba(128, 128, 128, 0.9);
  font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
  font-size: 11px;
  line-height: 1;
  user-select: none;
}
`.trim();

function getDefaultSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function getStyleParent(doc: Document): Element | null {
  return doc.head ?? doc.documentElement ?? null;
}

function parseSnapshot(raw: string | null): CssCacheSnapshot | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !('mode' in parsed) ||
      !('keys' in parsed)
    ) {
      return null;
    }
    const mode = parsed.mode === 'creator' ? 'creator' : 'user';
    if (!Array.isArray(parsed.keys)) return null;
    const keys = parsed.keys.filter(
      (item): item is string =>
        typeof item === 'string' && /^fl-[a-z0-9-]+$/.test(item),
    );
    return { mode, keys };
  } catch {
    return null;
  }
}

/**
 * Synchronously manages deterministic `fl-*` classes and `data-fl-*`
 * attributes on `<html>`, injects base/site stylesheets, and hydrates cached
 * state from `sessionStorage` at `document_start` to prevent FOUC.
 */
export function createCssManager(options: CssManagerOptions) {
  const { platform } = options;
  const doc = options.doc ?? document;
  const storage =
    options.storage === undefined ? getDefaultSessionStorage() : options.storage;
  const cacheKey = `${SESSION_CACHE_PREFIX}${platform}`;
  const siteStyleId = `focuslayer-site-${platform}`;
  const appliedKeys = new Set<string>();
  const adoptedSheets = new Map<string, CSSStyleSheet>();
  const adoptedSheetTexts = new Map<string, string>();
  let currentMode: 'user' | 'creator' | null = null;

  function syncAdoptedSheet(id: string, cssText: string): void {
    try {
      const StyleSheetCtor =
        doc.defaultView?.CSSStyleSheet ??
        (typeof CSSStyleSheet === 'function' ? CSSStyleSheet : null);
      if (
        typeof StyleSheetCtor !== 'function' ||
        !('adoptedStyleSheets' in doc) ||
        !Array.isArray(doc.adoptedStyleSheets)
      ) {
        return;
      }

      let sheet = adoptedSheets.get(id);
      if (!sheet) {
        sheet = new StyleSheetCtor();
        adoptedSheets.set(id, sheet);
      }

      if (typeof sheet.replaceSync !== 'function') {
        return;
      }

      if (adoptedSheetTexts.get(id) !== cssText) {
        sheet.replaceSync(cssText);
        adoptedSheetTexts.set(id, cssText);
      }

      if (!doc.adoptedStyleSheets.includes(sheet)) {
        doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
      }
    } catch {
      // Fall back silently to injected <style> elements if adoptedStyleSheets is unavailable.
    }
  }

  function applySnapshot(snapshot: CssCacheSnapshot): void {
    const root = doc.documentElement;
    if (!root) return;

    if (root.getAttribute('data-fl-active') !== 'true') {
      root.setAttribute('data-fl-active', 'true');
    }
    if (root.getAttribute('data-fl-platform') !== platform) {
      root.setAttribute('data-fl-platform', platform);
    }
    if (
      currentMode !== snapshot.mode ||
      root.getAttribute('data-fl-mode') !== snapshot.mode
    ) {
      root.setAttribute('data-fl-mode', snapshot.mode);
      currentMode = snapshot.mode;
    }

    const nextKeys = new Set(snapshot.keys);

    // Remove keys that transitioned OFF
    for (const prevKey of appliedKeys) {
      if (!nextKeys.has(prevKey)) {
        root.classList.remove(prevKey);
        root.removeAttribute(`data-${prevKey}`);
        appliedKeys.delete(prevKey);
      }
    }

    // Add keys that transitioned ON (or self-heal if host hydration stripped them)
    for (const nextKey of nextKeys) {
      const attrName = `data-${nextKey}`;
      if (
        !appliedKeys.has(nextKey) ||
        !root.classList.contains(nextKey) ||
        !root.hasAttribute(attrName)
      ) {
        root.classList.add(nextKey);
        root.setAttribute(attrName, '');
        appliedKeys.add(nextKey);
      }
    }

    // Sync unified blank-screen website block attribute for BASE_ENGINE_CSS
    const blockSiteKey = `fl-${platform}-block-entire-site`;
    if (nextKeys.has(blockSiteKey)) {
      if (root.getAttribute('data-fl-block-entire-site') !== 'true') {
        root.setAttribute('data-fl-block-entire-site', 'true');
      }
    } else if (root.hasAttribute('data-fl-block-entire-site')) {
      root.removeAttribute('data-fl-block-entire-site');
    }
  }

  function writeSessionCache(snapshot: CssCacheSnapshot): void {
    if (!storage) return;
    try {
      storage.setItem(cacheKey, JSON.stringify(snapshot));
    } catch {
      // Ignore quota or restricted storage errors on sandboxed pages.
    }
  }

  function hydrateFromSessionCache(): boolean {
    if (!storage) return false;
    try {
      const snapshot = parseSnapshot(storage.getItem(cacheKey));
      if (!snapshot) return false;
      applySnapshot(snapshot);
      return true;
    } catch {
      return false;
    }
  }

  function collectActiveKeys(state: EffectiveState): string[] {
    const keys: string[] = [];

    for (const def of GLOBAL_SWITCHES) {
      if (def.visualModifierKey && state.visualModifiers[def.visualModifierKey]) {
        keys.push(def.cssKey);
      }
    }

    const platformRules = state.rules[platform];
    for (const def of PLATFORM_SWITCHES[platform]) {
      if (platformRules[def.ruleKey] === true) {
        keys.push(def.cssKey);
      }
    }

    return keys;
  }

  function applyState(state: EffectiveState): void {
    // Self-heal stylesheets if a host SPA removed <style> elements during hydration
    ensureBaseStyles();
    injectSiteCss();
    const snapshot: CssCacheSnapshot = {
      mode: state.activeMode === 'CREATOR' ? 'creator' : 'user',
      keys: collectActiveKeys(state),
    };
    applySnapshot(snapshot);
    writeSessionCache(snapshot);
  }

  function ensureStyleElement(id: string, cssText: string): HTMLStyleElement {
    syncAdoptedSheet(id, cssText);
    const existing = doc.getElementById(id);
    if (existing && existing.tagName === 'STYLE') {
      if (existing.textContent !== cssText) {
        existing.textContent = cssText;
      }
      // Move from <html> into <head> once <head> exists, or re-attach if detached
      if (doc.head && existing.parentElement !== doc.head) {
        doc.head.appendChild(existing);
      } else if (!existing.isConnected) {
        getStyleParent(doc)?.appendChild(existing);
      }
      return existing as HTMLStyleElement;
    }

    const styleEl = doc.createElement('style');
    styleEl.id = id;
    styleEl.textContent = cssText;
    const parent = getStyleParent(doc);
    parent?.appendChild(styleEl);
    return styleEl;
  }

  function ensureBaseStyles(): HTMLStyleElement {
    return ensureStyleElement(ENGINE_STYLES_ID, BASE_ENGINE_CSS);
  }

  function injectSiteCss(cssText: string = options.siteCss ?? ''): HTMLStyleElement | null {
    const trimmed = cssText.trim();
    if (!trimmed) return null;
    return ensureStyleElement(siteStyleId, trimmed);
  }

  function getAppliedKeys(): readonly string[] {
    return [...appliedKeys];
  }

  function clear(): void {
    const root = doc.documentElement;
    if (root) {
      for (const key of appliedKeys) {
        root.classList.remove(key);
        root.removeAttribute(`data-${key}`);
      }
      root.removeAttribute('data-fl-active');
      root.removeAttribute('data-fl-platform');
      root.removeAttribute('data-fl-mode');
      root.removeAttribute('data-fl-block-entire-site');
    }
    appliedKeys.clear();
    currentMode = null;

    doc.getElementById(ENGINE_STYLES_ID)?.remove();
    doc.getElementById(siteStyleId)?.remove();

    try {
      if (
        adoptedSheets.size > 0 &&
        'adoptedStyleSheets' in doc &&
        Array.isArray(doc.adoptedStyleSheets)
      ) {
        const tracked = new Set(adoptedSheets.values());
        doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(
          (sheet) => !tracked.has(sheet),
        );
      }
    } catch {
      // Ignore environments where adoptedStyleSheets is read-only or unsupported.
    }
    adoptedSheets.clear();
    adoptedSheetTexts.clear();
  }

  function destroy(): void {
    clear();
  }

  return {
    hydrateFromSessionCache,
    applyState,
    ensureBaseStyles,
    injectSiteCss,
    getAppliedKeys,
    clear,
    destroy,
  };
}

export type CssManager = ReturnType<typeof createCssManager>;
