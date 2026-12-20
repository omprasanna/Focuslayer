// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { KeywordFilter } from '../../types/index.ts';
import {
  KEYWORD_MUTER_RULE_KEY,
  applyKeywordMuter,
  clearKeywordMuter,
  compileKeywordMatchers,
} from '../keywordMuter.ts';
import { createMediaGuard } from '../mediaGuard.ts';
import {
  PLACEHOLDER_BANNER_ATTR,
  PLACEHOLDER_HOST_ATTR,
} from '../placeholder.ts';

function makeRule(
  overrides: Partial<KeywordFilter> & Pick<KeywordFilter, 'id' | 'pattern'>,
): KeywordFilter {
  return {
    isRegex: false,
    platforms: ['ALL'],
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('keywordMuter', () => {
  it('compiles enabled rules matching platform scope and skips invalid regexes', () => {
    const rules: KeywordFilter[] = [
      makeRule({ id: '1', pattern: 'spoiler', platforms: ['ALL'] }),
      makeRule({ id: '2', pattern: 'crypto', platforms: ['x'] }),
      makeRule({ id: '3', pattern: 'disabled', enabled: false }),
      makeRule({ id: '4', pattern: '[invalid(', isRegex: true }),
      makeRule({ id: '5', pattern: 'ep\\s*\\d+', isRegex: true, platforms: ['youtube'] }),
    ];

    const yt = compileKeywordMatchers(rules, 'youtube');
    expect(yt.map((m) => m.id)).toEqual(['1', '5']);

    const x = compileKeywordMatchers(rules, 'x');
    expect(x.map((m) => m.id)).toEqual(['1', '2']);
  });

  it('hides matching cards with scroll-safe placeholders and emits keywords analytics once', () => {
    document.body.innerHTML = `
      <main id="feed">
        <ytd-rich-item-renderer id="card-1">
          <h3>Huge SPOILER ending explained</h3>
          <video autoplay></video>
        </ytd-rich-item-renderer>
        <ytd-rich-item-renderer id="card-2">
          <h3>TypeScript strict mode tips</h3>
        </ytd-rich-item-renderer>
        <ytd-rich-item-renderer id="card-3">
          <h3>Show Finale Ep 12 Review</h3>
        </ytd-rich-item-renderer>
      </main>
    `;

    const video = document.querySelector('#card-1 video') as HTMLVideoElement;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    const mediaGuard = createMediaGuard({ doc: document });
    const recordHidden = vi.fn();

    const keywords: KeywordFilter[] = [
      makeRule({ id: 'k1', pattern: 'spoiler', platforms: ['ALL'] }),
      makeRule({ id: 'k2', pattern: 'ep\\s+\\d+', isRegex: true, platforms: ['youtube'] }),
    ];

    const hiddenFirst = applyKeywordMuter({
      platform: 'youtube',
      roots: [document.body],
      keywords,
      mediaGuard,
      recordHidden,
    });

    expect(hiddenFirst).toBe(2);
    expect(recordHidden).toHaveBeenCalledTimes(1);
    expect(recordHidden).toHaveBeenCalledWith('keywords', 2);

    const card1 = document.getElementById('card-1')!;
    const card2 = document.getElementById('card-2')!;
    const card3 = document.getElementById('card-3')!;

    expect(card1.getAttribute(PLACEHOLDER_HOST_ATTR)).toBe('true');
    expect(card1.querySelector(`[${PLACEHOLDER_BANNER_ATTR}="true"]`)?.textContent).toContain(
      'muted keyword',
    );
    // Original DOM content is preserved (not deleted)
    expect(card1.querySelector('h3')?.textContent).toContain('SPOILER');
    expect(video.muted).toBe(true);
    expect(pauseSpy).toHaveBeenCalled();

    expect(card2.getAttribute(PLACEHOLDER_HOST_ATTR)).toBeNull();
    expect(card3.getAttribute(PLACEHOLDER_HOST_ATTR)).toBe('true');

    // Re-running scan must not double-count
    const hiddenSecond = applyKeywordMuter({
      platform: 'youtube',
      roots: [document.body],
      keywords,
      mediaGuard,
      recordHidden,
    });
    expect(hiddenSecond).toBe(0);
    expect(recordHidden).toHaveBeenCalledTimes(1);

    // Clear restores original cards and releases counted tracking
    const restored = clearKeywordMuter(document, mediaGuard);
    expect(restored).toBe(2);
    expect(card1.getAttribute(PLACEHOLDER_HOST_ATTR)).toBeNull();
    expect(card1.getAttribute('data-fl-counted')).toBeNull();
    expect(card1.getAttribute('data-fl-counted-rules')).toBeNull();
    expect(video.muted).toBe(false);
    expect(KEYWORD_MUTER_RULE_KEY).toBe('keyword_muter');
  });

  it('ignores banner text so "focuslayer" or "muted keyword" rules never double-match', () => {
    document.body.innerHTML = `
      <shreddit-post id="p1">
        <span>Actual safe content</span>
        <div data-fl-placeholder-banner="true">Hidden by FocusLayer · muted keyword</div>
      </shreddit-post>
    `;

    const hidden = applyKeywordMuter({
      platform: 'reddit',
      roots: [document.body],
      keywords: [makeRule({ id: 'k1', pattern: 'focuslayer', platforms: ['reddit'] })],
    });
    expect(hidden).toBe(0);
  });

  it('bypasses muting when isExempt is true', () => {
    document.body.innerHTML = `
      <article data-testid="tweet">Breaking spoiler alert</article>
    `;

    const recordHidden = vi.fn();
    const hidden = applyKeywordMuter({
      platform: 'x',
      roots: [document.body],
      keywords: [makeRule({ id: 'k1', pattern: 'spoiler', platforms: ['ALL'] })],
      isExempt: true,
      recordHidden,
    });

    expect(hidden).toBe(0);
    expect(recordHidden).not.toHaveBeenCalled();
  });

  it('collapses nested Facebook FeedUnit / role=article cards only once without nesting placeholders', () => {
    document.body.innerHTML = `
      <div role="feed">
        <div data-pagelet="FeedUnit_1" id="outer-unit">
          <div role="article" id="inner-article">
            <span>Huge spoiler inside nested article</span>
          </div>
        </div>
      </div>
    `;

    const recordHidden = vi.fn();
    const hidden = applyKeywordMuter({
      platform: 'facebook',
      roots: [document.getElementById('inner-article')!, document.body],
      keywords: [makeRule({ id: 'k1', pattern: 'spoiler', platforms: ['facebook'] })],
      recordHidden,
    });

    expect(hidden).toBe(1);
    expect(recordHidden).toHaveBeenCalledTimes(1);
    expect(recordHidden).toHaveBeenCalledWith('keywords', 1);
    expect(document.getElementById('outer-unit')?.getAttribute(PLACEHOLDER_HOST_ATTR)).toBe('true');
    expect(document.getElementById('inner-article')?.getAttribute(PLACEHOLDER_HOST_ATTR)).toBeNull();
  });
});
