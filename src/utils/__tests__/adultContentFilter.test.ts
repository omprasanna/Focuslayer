import { describe, expect, it } from 'vitest';
import type { AdultContentConfig } from '../../types/index.ts';
import {
  ADULT_BLOCK_DOMAINS,
  ADULT_KEYWORD_REGEX_FILTER,
  ADULT_KEYWORD_REGEX_FILTERS,
  ADULT_TLD_REGEX_FILTER,
  SAFESEARCH_DNR_SPECS,
  applySafeSearchToUrl,
  hasAdultTld,
  hasExplicitAdultKeyword,
  isAdultDomain,
  matchAdultContentUrl,
} from '../adultContentFilter.ts';

function makeConfig(
  overrides: Partial<AdultContentConfig> = {},
): AdultContentConfig {
  return {
    enabled: true,
    blockAdultDomains: true,
    blockAdultTlds: true,
    blockExplicitKeywords: true,
    enforceSafeSearch: true,
    allowExceptions: true,
    redirectUrl: null,
    ...overrides,
  };
}

describe('adultContentFilter', () => {
  it('contains 100+ deduplicated lowercase bare adult domains', () => {
    expect(ADULT_BLOCK_DOMAINS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(ADULT_BLOCK_DOMAINS).size).toBe(ADULT_BLOCK_DOMAINS.length);
    for (const domain of ADULT_BLOCK_DOMAINS) {
      expect(domain).toBe(domain.toLowerCase());
      expect(domain).not.toMatch(/^www\./);
      expect(domain).not.toMatch(/\s|\/|:/);
    }
  });

  it('matches built-in adult domains and subdomains accurately', () => {
    expect(isAdultDomain('pornhub.com')).toBe(true);
    expect(isAdultDomain('www.pornhub.com')).toBe(true);
    expect(isAdultDomain('m.xvideos.com')).toBe(true);
    expect(isAdultDomain('notpornhub.com')).toBe(false);
    expect(isAdultDomain('wikipedia.org')).toBe(false);
  });

  it('matches dedicated adult TLDs', () => {
    expect(hasAdultTld('example.xxx')).toBe(true);
    expect(hasAdultTld('sub.site.adult')).toBe(true);
    expect(hasAdultTld('test.porn')).toBe(true);
    expect(hasAdultTld('test.sex')).toBe(true);
    expect(hasAdultTld('example.com')).toBe(false);
  });

  it('matches explicit NSFW keywords on boundaries without false positives', () => {
    expect(hasExplicitAdultKeyword('https://example.com/porn-videos')).toBe(true);
    expect(hasExplicitAdultKeyword('https://example.com/search?q=hentai')).toBe(true);
    expect(hasExplicitAdultKeyword('https://nsfw.example.org/')).toBe(true);

    // Common false-positive words must NOT match
    expect(hasExplicitAdultKeyword('https://www.essex.gov.uk/')).toBe(false);
    expect(hasExplicitAdultKeyword('https://www.sussex.ac.uk/')).toBe(false);
    expect(hasExplicitAdultKeyword('https://www.scunthorpe.co.uk/')).toBe(false);
    expect(hasExplicitAdultKeyword('https://example.com/analysis')).toBe(false);

    // DNR regex filters match host-leading, path, and query keywords without false positives
    const kwDnrRe = new RegExp(ADULT_KEYWORD_REGEX_FILTER, 'i');
    expect(kwDnrRe.test('https://nsfw.example.org/')).toBe(true);
    expect(kwDnrRe.test('https://porn.example.com/')).toBe(true);
    expect(kwDnrRe.test('https://example.com/porn-videos')).toBe(true);
    expect(kwDnrRe.test('https://example.com/search?q=hentai')).toBe(true);
    expect(kwDnrRe.test('https://notporn.com/')).toBe(false);
    expect(kwDnrRe.test('https://www.essex.gov.uk/')).toBe(false);
    expect(kwDnrRe.test('https://www.sussex.ac.uk/')).toBe(false);

    const tldDnrRe = new RegExp(ADULT_TLD_REGEX_FILTER, 'i');
    expect(tldDnrRe.test('https://site.xxx/')).toBe(true);
    expect(tldDnrRe.test('https://sub.site.adult:8080/home')).toBe(true);
    expect(tldDnrRe.test('https://example.com/')).toBe(false);
  });

  it('respects master enabled flag, sub-toggles, and ignores localhost/non-http(s)', () => {
    expect(
      matchAdultContentUrl('https://www.pornhub.com/', makeConfig({ enabled: false })),
    ).toEqual({ matched: false });

    expect(
      matchAdultContentUrl('https://www.pornhub.com/', makeConfig()),
    ).toEqual({ matched: true, matchType: 'domain' });

    expect(
      matchAdultContentUrl('https://site.xxx/', makeConfig()),
    ).toEqual({ matched: true, matchType: 'tld' });

    expect(
      matchAdultContentUrl('https://example.com/porn', makeConfig()),
    ).toEqual({ matched: true, matchType: 'keyword' });

    // Sub-toggles off
    expect(
      matchAdultContentUrl(
        'https://www.beeg.com/',
        makeConfig({ blockAdultDomains: false }),
      ),
    ).toEqual({ matched: false });
    expect(
      matchAdultContentUrl(
        'https://www.pornhub.com/',
        makeConfig({ blockAdultDomains: false, blockExplicitKeywords: false }),
      ),
    ).toEqual({ matched: false });
    expect(
      matchAdultContentUrl(
        'https://site.adult/',
        makeConfig({ blockAdultTlds: false }),
      ),
    ).toEqual({ matched: false });
    expect(
      matchAdultContentUrl(
        'https://site.xxx/',
        makeConfig({ blockAdultTlds: false, blockExplicitKeywords: false }),
      ),
    ).toEqual({ matched: false });
    expect(
      matchAdultContentUrl(
        'https://example.com/porn',
        makeConfig({ blockExplicitKeywords: false }),
      ),
    ).toEqual({ matched: false });

    // Localhost and non-http(s) ignored
    expect(
      matchAdultContentUrl('http://localhost:3000/porn', makeConfig()),
    ).toEqual({ matched: false });
    expect(
      matchAdultContentUrl('chrome://extensions', makeConfig()),
    ).toEqual({ matched: false });
  });

  it('catches explicit search queries, mirror domains, RE2-safe chunks, and rewrites SafeSearch URLs', () => {
    // Screenshot regression cases
    expect(
      hasExplicitAdultKeyword(
        'https://www.google.com/search?q=huge+boob+sex&source=lnms',
      ),
    ).toBe(true);
    expect(
      hasExplicitAdultKeyword('https://www.google.co.in/search?q=free+sex'),
    ).toBe(true);
    expect(isAdultDomain('goldtits.com')).toBe(true);
    expect(isAdultDomain('theyarehuge.com')).toBe(true);
    expect(isAdultDomain('xnxx2.com')).toBe(true);
    expect(hasExplicitAdultKeyword('https://www.xnxx2.com/search/test')).toBe(
      true,
    );
    expect(hasExplicitAdultKeyword('https://xvideos99.example/')).toBe(true);

    // Common false positives remain unflagged
    expect(hasExplicitAdultKeyword('https://www.google.com/search?q=essex+weather')).toBe(false);
    expect(hasExplicitAdultKeyword('https://www.google.com/search?q=charles+dickens')).toBe(false);
    expect(hasExplicitAdultKeyword('https://www.google.com/search?q=cocktail+recipes')).toBe(false);
    expect(hasExplicitAdultKeyword('https://www.google.com/search?q=sexism+definition')).toBe(false);
    expect(hasExplicitAdultKeyword('https://en.wikipedia.org/wiki/Human_sexuality')).toBe(false);

    // All chunked regex filters are compact and RE2-safe (no `.*` prefix)
    expect(ADULT_KEYWORD_REGEX_FILTERS.length).toBeGreaterThanOrEqual(4);
    for (const pattern of ADULT_KEYWORD_REGEX_FILTERS) {
      expect(pattern.length).toBeLessThan(180);
      expect(pattern).not.toContain('.*');
    }

    // SafeSearch DNR specs keep first 5 in order + regional Google & Brave
    expect(SAFESEARCH_DNR_SPECS.length).toBe(8);
    expect(
      applySafeSearchToUrl(
        'https://www.google.com/search?q=cats',
        makeConfig(),
      ),
    ).toBe('https://www.google.com/search?q=cats&safe=active');
    expect(
      applySafeSearchToUrl(
        'https://www.google.com/search?q=cats&safe=active',
        makeConfig(),
      ),
    ).toBeNull();
    expect(
      applySafeSearchToUrl(
        'https://www.google.co.in/search?q=cats',
        makeConfig(),
      ),
    ).toBe('https://www.google.co.in/search?q=cats&safe=active');
    expect(
      applySafeSearchToUrl(
        'https://www.bing.com/search?q=cats',
        makeConfig(),
      ),
    ).toBe('https://www.bing.com/search?q=cats&adlt=strict');
    expect(
      applySafeSearchToUrl(
        'https://search.brave.com/search?q=cats',
        makeConfig(),
      ),
    ).toBe('https://search.brave.com/search?q=cats&safesearch=strict');

    // `18+` search query matching uses whitespace/end boundary only
    expect(
      hasExplicitAdultKeyword('https://www.google.com/search?q=18%2B+videos'),
    ).toBe(true);
    expect(
      hasExplicitAdultKeyword('https://www.google.com/search?q=18%2B-2'),
    ).toBe(false);
    expect(
      hasExplicitAdultKeyword('https://www.google.com/search?q=18%2B%2B'),
    ).toBe(false);
  });
});
