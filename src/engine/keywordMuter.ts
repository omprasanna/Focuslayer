import type {
  ContentType,
  KeywordFilter,
  PlatformId,
} from '../types/index.ts';
import { clearCountedByRule, markElementCounted } from './counting.ts';
import type { MediaGuard } from './mediaGuard.ts';
import {
  PLACEHOLDER_BANNER_ATTR,
  PLACEHOLDER_HOST_ATTR,
  collapseWithPlaceholder,
  restorePlaceholdersByRule,
} from './placeholder.ts';

export const KEYWORD_MUTER_RULE_KEY = 'keyword_muter';

export const PLATFORM_CARD_SELECTORS: Readonly<Record<PlatformId, string>> = {
  youtube: [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-reel-item-renderer',
    'ytd-comment-thread-renderer',
  ].join(', '),
  x: 'article[data-testid="tweet"]',
  reddit: [
    'shreddit-post',
    'article',
    '[data-testid="post-container"]',
    'shreddit-comment',
  ].join(', '),
  instagram: 'article, [role="dialog"] article',
  facebook: '[role="article"], [data-pagelet^="FeedUnit_"]',
  linkedin: [
    '.feed-shared-update-v2',
    '[data-urn^="urn:li:activity:"]',
    'div[data-id^="urn:li:activity:"]',
  ].join(', '),
  tiktok: [
    '[data-e2e="recommend-list-item-container"]',
    '[data-e2e="search_top-item"]',
    '[data-e2e="search-card-container"]',
    '[data-e2e="user-post-item"]',
  ].join(', '),
};

export interface CompiledKeywordMatcher {
  id: string;
  isRegex: boolean;
  test: (normalizedText: string, rawText: string) => boolean;
}

export interface KeywordMuterOptions {
  platform: PlatformId;
  roots: readonly Element[];
  keywords: readonly KeywordFilter[];
  mediaGuard?: Pick<
    MediaGuard,
    'silenceMediaInContainer' | 'releaseMediaInContainer'
  >;
  recordHidden?: (contentType: ContentType, count?: number) => void;
  isExempt?: boolean;
  cardSelectors?: string;
}

/**
 * Compiles enabled keyword/regex rules scoped to `platform` (or `'ALL'`).
 * Invalid regex patterns are safely skipped so host pages never break.
 */
export function compileKeywordMatchers(
  keywords: readonly KeywordFilter[],
  platform: PlatformId,
): CompiledKeywordMatcher[] {
  const matchers: CompiledKeywordMatcher[] = [];

  for (const rule of keywords) {
    if (!rule.enabled) continue;
    const inScope =
      rule.platforms[0] === 'ALL' ||
      (rule.platforms as readonly string[]).includes(platform);
    if (!inScope) continue;

    const pattern = rule.pattern.trim();
    if (!pattern) continue;

    if (rule.isRegex) {
      try {
        const regex = new RegExp(pattern, 'i');
        matchers.push({
          id: rule.id,
          isRegex: true,
          test: (_normalized, raw) => regex.test(raw),
        });
      } catch {
        // Skip invalid regexes safely.
      }
    } else {
      const needle = pattern.toLowerCase();
      matchers.push({
        id: rule.id,
        isRegex: false,
        test: (normalized) => normalized.includes(needle),
      });
    }
  }

  return matchers;
}

function collectTextExcludingBanners(node: Node, parts: string[]): void {
  if (node.nodeType === 3) {
    if (node.textContent) {
      parts.push(node.textContent);
    }
    return;
  }
  if (node.nodeType === 1) {
    if ((node as Element).getAttribute(PLACEHOLDER_BANNER_ATTR) === 'true') {
      return;
    }
  }
  for (const child of node.childNodes) {
    collectTextExcludingBanners(child, parts);
  }
}

function extractCardText(card: Element): string {
  const hasBanner = card.querySelector(`[${PLACEHOLDER_BANNER_ATTR}="true"]`);
  if (!hasBanner) {
    return card.textContent ?? '';
  }

  const parts: string[] = [];
  collectTextExcludingBanners(card, parts);
  return parts.join(' ');
}

function matchesAny(
  text: string,
  matchers: readonly CompiledKeywordMatcher[],
): boolean {
  if (!text) return false;
  const normalized = text.toLowerCase();
  for (const matcher of matchers) {
    if (matcher.test(normalized, text)) {
      return true;
    }
  }
  return false;
}

/**
 * Matches feed cards, titles, and captions inside `roots` against user-defined
 * global or per-site keywords/regexes, collapsing matched cards into
 * scroll-safe placeholders and emitting `keywords` analytics without double-counting.
 */
export function applyKeywordMuter(options: KeywordMuterOptions): number {
  if (options.isExempt) return 0;

  const matchers = compileKeywordMatchers(options.keywords, options.platform);
  if (matchers.length === 0) return 0;

  const selector =
    options.cardSelectors ?? PLATFORM_CARD_SELECTORS[options.platform];
  if (!selector.trim()) return 0;

  const seenCards = new Set<Element>();
  let newlyHidden = 0;

  for (const root of options.roots) {
    const candidates: Element[] = [];
    try {
      if (root.matches(selector)) {
        candidates.push(root);
      }
      const closestCard = root.closest(selector);
      if (closestCard) {
        candidates.push(closestCard);
      }
      const descendants = root.querySelectorAll(selector);
      for (const el of descendants) {
        candidates.push(el);
      }
    } catch {
      continue;
    }

    for (const card of candidates) {
      if (seenCards.has(card)) continue;
      seenCards.add(card);

      // Avoid nesting placeholders or collapsing inner/outer duplicate card pairs.
      if (
        card.parentElement?.closest(selector) ||
        card.getAttribute(PLACEHOLDER_HOST_ATTR) === 'true' ||
        card.parentElement?.closest(`[${PLACEHOLDER_HOST_ATTR}="true"]`) ||
        card.querySelector(`[${PLACEHOLDER_HOST_ATTR}="true"]`)
      ) {
        continue;
      }

      const rawText = extractCardText(card);
      if (!matchesAny(rawText, matchers)) {
        continue;
      }

      const collapsed = collapseWithPlaceholder(card as HTMLElement, {
        ruleKey: KEYWORD_MUTER_RULE_KEY,
        contentType: 'keywords',
        label: 'muted keyword',
        mediaGuard: options.mediaGuard,
      });

      if (collapsed && markElementCounted(card, KEYWORD_MUTER_RULE_KEY)) {
        newlyHidden += 1;
      }
    }
  }

  if (newlyHidden > 0) {
    options.recordHidden?.('keywords', newlyHidden);
  }

  return newlyHidden;
}

/**
 * Restores all feed cards collapsed by the keyword muter and clears their
 * `keyword_muter` counted tracking so toggled rules re-evaluate cleanly.
 */
export function clearKeywordMuter(
  doc: ParentNode = document,
  mediaGuard?: Pick<MediaGuard, 'releaseMediaInContainer'>,
): number {
  const restored = restorePlaceholdersByRule(
    KEYWORD_MUTER_RULE_KEY,
    doc,
    mediaGuard,
  );
  clearCountedByRule(KEYWORD_MUTER_RULE_KEY, doc);
  return restored;
}
