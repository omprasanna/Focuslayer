import type {
  EffectiveState,
  PlatformId,
  VisualModifierKey,
  WhitelistEntry,
} from '../types/index.ts';

const VISUAL_MODIFIER_RULE_MAP: Readonly<Record<string, VisualModifierKey>> = {
  blur_thumbnails: 'blurThumbnails',
  blurthumbnails: 'blurThumbnails',
  global_blur_thumbnails: 'blurThumbnails',
  stop_autoplay: 'stopAutoplay',
  stopautoplay: 'stopAutoplay',
  global_stop_autoplay: 'stopAutoplay',
  grayscale_mode: 'grayscaleMode',
  grayscalemode: 'grayscaleMode',
  global_grayscale_mode: 'grayscaleMode',
};

const X_RESERVED_SEGMENTS = new Set([
  'home',
  'explore',
  'notifications',
  'messages',
  'i',
  'search',
  'settings',
  'compose',
  'bookmarks',
  'lists',
  'communities',
  'login',
  'signup',
  'tos',
  'privacy',
]);

const INSTAGRAM_RESERVED_SEGMENTS = new Set([
  'p',
  'reel',
  'reels',
  'stories',
  'explore',
  'direct',
  'accounts',
  'create',
  'about',
  'developer',
  'legal',
]);

const FACEBOOK_RESERVED_SEGMENTS = new Set([
  'watch',
  'marketplace',
  'gaming',
  'reel',
  'reels',
  'stories',
  'events',
  'messages',
  'notifications',
  'settings',
  'friends',
  'bookmarks',
  'home.php',
  'profile.php',
]);

function trimSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, '');
}

/**
 * Normalizes a whitelist handle, channel ID, or subreddit identifier into a
 * consistent lowercase key for matching against URLs and DOM anchors.
 */
export function normalizeWhitelistIdentifier(raw: string): string {
  return trimSlashes(raw.trim().toLowerCase());
}

function getComparisonKeys(raw: string): string[] {
  const normalized = normalizeWhitelistIdentifier(raw);
  if (!normalized) return [];

  const keys = new Set<string>([normalized]);
  if (normalized.startsWith('@')) {
    keys.add(normalized.slice(1));
  } else if (normalized.startsWith('r/')) {
    keys.add(normalized.slice(2));
  } else if (normalized.startsWith('u/')) {
    keys.add(normalized.slice(2));
  } else if (normalized.startsWith('user/')) {
    keys.add(`u/${normalized.slice(5)}`);
  } else if (normalized.startsWith('channel/')) {
    keys.add(normalized.slice(8));
  }
  return [...keys];
}

function addCandidate(set: Set<string>, raw: string | null | undefined): void {
  if (!raw) return;
  for (const key of getComparisonKeys(raw)) {
    set.add(key);
  }
}

function extractPathnameSegments(win: Window): string[] {
  return win.location.pathname
    .split('/')
    .map((segment) => decodeURIComponentSafe(segment).trim())
    .filter((segment) => segment.length > 0);
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractHrefPath(el: Element): string | null {
  const href = el.getAttribute('href');
  if (!href) return null;
  if (href.startsWith('/')) {
    const queryIdx = href.search(/[?#]/);
    return queryIdx === -1 ? href : href.slice(0, queryIdx);
  }
  try {
    return new URL(href).pathname;
  } catch {
    return null;
  }
}

function detectYouTubeIdentifiers(
  doc: Document,
  win: Window,
  ids: Set<string>,
): void {
  const segments = extractPathnameSegments(win);
  const first = segments[0] ?? '';
  const second = segments[1] ?? '';

  if (first.startsWith('@')) {
    addCandidate(ids, first);
  } else if (
    (first === 'channel' || first === 'c' || first === 'user') &&
    second
  ) {
    addCandidate(ids, `${first}/${second}`);
    if (first === 'channel') {
      addCandidate(ids, second);
    }
  }

  if (first === 'watch' || first === 'shorts') {
    const channelMeta = doc.querySelector('meta[itemprop="channelId"]');
    const metaContent = channelMeta?.getAttribute('content');
    if (metaContent) {
      addCandidate(ids, `channel/${metaContent}`);
    }

    const ownerAnchors = doc.querySelectorAll(
      [
        'ytd-video-owner-renderer a[href^="/@"]',
        'ytd-video-owner-renderer a[href^="/channel/"]',
        '#owner #channel-name a',
      ].join(', '),
    );
    for (const anchor of ownerAnchors) {
      const path = extractHrefPath(anchor);
      if (!path) continue;
      const parts = trimSlashes(path).split('/');
      const p0 = parts[0] ?? '';
      const p1 = parts[1] ?? '';
      if (p0.startsWith('@')) {
        addCandidate(ids, p0);
      } else if (p0 === 'channel' && p1) {
        addCandidate(ids, `channel/${p1}`);
      }
    }
  }
}

function detectXIdentifiers(
  doc: Document,
  win: Window,
  ids: Set<string>,
): void {
  const segments = extractPathnameSegments(win);
  const first = segments[0] ?? '';
  if (
    first &&
    !X_RESERVED_SEGMENTS.has(first.toLowerCase()) &&
    /^[a-zA-Z0-9_]{1,15}$/.test(first)
  ) {
    addCandidate(ids, `@${first}`);
  }

  if (first.length > 0 && !X_RESERVED_SEGMENTS.has(first.toLowerCase())) {
    const headerName = doc.querySelector('[data-testid="UserName"]');
    if (headerName?.textContent) {
      const handleMatch = /@([a-zA-Z0-9_]{1,15})/.exec(headerName.textContent);
      if (handleMatch?.[1]) {
        addCandidate(ids, `@${handleMatch[1]}`);
      }
    }
  }
}

function detectRedditIdentifiers(
  doc: Document,
  win: Window,
  ids: Set<string>,
): void {
  const segments = extractPathnameSegments(win);
  const first = (segments[0] ?? '').toLowerCase();
  const second = segments[1] ?? '';

  if (first === 'r' && second) {
    addCandidate(ids, `r/${second}`);
  } else if ((first === 'u' || first === 'user') && second) {
    addCandidate(ids, `u/${second}`);
  }

  if (first === 'r') {
    const subredditHeader = doc.querySelector(
      'shreddit-subreddit-header[prefixed-name]',
    );
    addCandidate(ids, subredditHeader?.getAttribute('prefixed-name'));

    const subredditLink = doc.querySelector('a[data-testid="subreddit-name"]');
    addCandidate(ids, subredditLink?.textContent);
  }

  // Only inspect single-post author/subreddit on comment permalink pages
  if (segments.includes('comments')) {
    const post = doc.querySelector('shreddit-post[subreddit-prefixed-name]');
    addCandidate(ids, post?.getAttribute('subreddit-prefixed-name'));
    const author = post?.getAttribute('author');
    if (author) {
      addCandidate(ids, `u/${author}`);
    }
  }
}

function detectInstagramIdentifiers(
  doc: Document,
  win: Window,
  ids: Set<string>,
): void {
  const segments = extractPathnameSegments(win);
  const first = segments[0] ?? '';
  if (
    first &&
    !INSTAGRAM_RESERVED_SEGMENTS.has(first.toLowerCase()) &&
    /^[a-zA-Z0-9._]{1,30}$/.test(first)
  ) {
    addCandidate(ids, `@${first}`);
  }

  if (first === 'p' || first === 'reel' || first === 'reels') {
    const articleHeaderLink = doc.querySelector(
      'article header a[href^="/"]',
    );
    const path = articleHeaderLink ? extractHrefPath(articleHeaderLink) : null;
    if (path) {
      const handle = trimSlashes(path).split('/')[0] ?? '';
      if (handle && !INSTAGRAM_RESERVED_SEGMENTS.has(handle.toLowerCase())) {
        addCandidate(ids, `@${handle}`);
      }
    }
  }
}

function detectTikTokIdentifiers(
  doc: Document,
  win: Window,
  ids: Set<string>,
): void {
  const segments = extractPathnameSegments(win);
  const first = segments[0] ?? '';
  if (first.startsWith('@')) {
    addCandidate(ids, first);
  }

  if (first.startsWith('@') || segments.includes('video')) {
    const authorTitle = doc.querySelector('[data-e2e="user-title"]');
    if (authorTitle?.textContent?.trim()) {
      addCandidate(ids, `@${authorTitle.textContent.trim().replace(/^@/, '')}`);
    }

    const authorLink = doc.querySelector(
      'a[data-e2e="video-author-avatar"], [data-e2e="browse-username"] a[href^="/@"]',
    );
    const path = authorLink ? extractHrefPath(authorLink) : null;
    if (path) {
      const handle = trimSlashes(path).split('/')[0] ?? '';
      if (handle.startsWith('@')) {
        addCandidate(ids, handle);
      }
    }
  }
}

function detectFacebookIdentifiers(
  _doc: Document,
  win: Window,
  ids: Set<string>,
): void {
  const segments = extractPathnameSegments(win);
  const first = (segments[0] ?? '').toLowerCase();
  const second = segments[1] ?? '';

  if (first === 'groups' && second) {
    addCandidate(ids, `groups/${second}`);
    return;
  }

  if (first === 'profile.php') {
    const params = new URLSearchParams(win.location.search);
    const profileId = params.get('id');
    if (profileId) {
      addCandidate(ids, profileId);
    }
    return;
  }

  if (first && !FACEBOOK_RESERVED_SEGMENTS.has(first)) {
    addCandidate(ids, segments[0]);
  }
}

function detectLinkedInIdentifiers(
  _doc: Document,
  win: Window,
  ids: Set<string>,
): void {
  const segments = extractPathnameSegments(win);
  const first = (segments[0] ?? '').toLowerCase();
  const second = segments[1] ?? '';

  if (
    (first === 'in' || first === 'company' || first === 'school') &&
    second
  ) {
    addCandidate(ids, `${first}/${second}`);
  }
}

/**
 * Detects channel, profile, handle, or subreddit identifiers for the active
 * page across all 7 supported platforms using URL pathname and DOM anchors.
 */
export function detectCurrentIdentifiers(
  platform: PlatformId,
  doc: Document = document,
  win: Window = window,
): string[] {
  const ids = new Set<string>();

  switch (platform) {
    case 'youtube':
      detectYouTubeIdentifiers(doc, win, ids);
      break;
    case 'x':
      detectXIdentifiers(doc, win, ids);
      break;
    case 'reddit':
      detectRedditIdentifiers(doc, win, ids);
      break;
    case 'instagram':
      detectInstagramIdentifiers(doc, win, ids);
      break;
    case 'tiktok':
      detectTikTokIdentifiers(doc, win, ids);
      break;
    case 'facebook':
      detectFacebookIdentifiers(doc, win, ids);
      break;
    case 'linkedin':
      detectLinkedInIdentifiers(doc, win, ids);
      break;
  }

  return [...ids];
}

/**
 * Resolves the union of `exemptRules` granted by matching whitelist entries
 * for the given `platform` and detected page `identifiers`.
 */
export function resolveExemptRules(
  whitelist: readonly WhitelistEntry[],
  platform: PlatformId,
  identifiers: readonly string[],
): Set<string> {
  const exempt = new Set<string>();
  if (whitelist.length === 0 || identifiers.length === 0) {
    return exempt;
  }

  const pageKeys = new Set<string>();
  for (const id of identifiers) {
    for (const key of getComparisonKeys(id)) {
      pageKeys.add(key);
    }
  }

  for (const entry of whitelist) {
    if (entry.platform !== platform) continue;
    const entryKeys = getComparisonKeys(entry.identifier);
    const matches = entryKeys.some((key) => pageKeys.has(key));
    if (!matches) continue;

    for (const rule of entry.exemptRules) {
      const cleaned = rule.trim();
      if (cleaned) {
        exempt.add(cleaned);
      }
    }
  }

  return exempt;
}

/**
 * Returns a non-mutating copy of `state` with whitelisted rules and visual
 * modifiers disabled for `platform`. Returns the exact input reference when
 * `exemptRules` is empty.
 */
export function applyWhitelistToState(
  state: EffectiveState,
  platform: PlatformId,
  exemptRules: ReadonlySet<string>,
): EffectiveState {
  if (exemptRules.size === 0) {
    return state;
  }

  const bypassAll = exemptRules.has('*') || exemptRules.has('all');
  const nextVisualModifiers = { ...state.visualModifiers };
  const nextPlatformRules: Record<string, boolean> = {
    ...state.rules[platform],
  };

  if (bypassAll) {
    nextVisualModifiers.blurThumbnails = false;
    nextVisualModifiers.stopAutoplay = false;
    nextVisualModifiers.grayscaleMode = false;
    for (const key of Object.keys(nextPlatformRules)) {
      nextPlatformRules[key] = false;
    }
  } else {
    for (const rule of exemptRules) {
      const normalized = rule.toLowerCase();
      const modifierKey = VISUAL_MODIFIER_RULE_MAP[normalized];
      if (modifierKey) {
        nextVisualModifiers[modifierKey] = false;
      }
      if (Object.prototype.hasOwnProperty.call(nextPlatformRules, rule)) {
        nextPlatformRules[rule] = false;
      }
    }
  }

  return {
    ...state,
    visualModifiers: nextVisualModifiers,
    rules: {
      ...state.rules,
      [platform]: nextPlatformRules,
    },
  };
}
