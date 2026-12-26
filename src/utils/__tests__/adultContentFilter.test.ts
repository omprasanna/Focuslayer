import { describe, expect, it } from 'vitest';
import type { AdultContentConfig } from '../../types/index.ts';
import {
  ADULT_BLOCK_DOMAINS,
  ADULT_COMPOUND_HOST_REGEX_FILTERS,
  ADULT_KEYWORD_REGEX_FILTER,
  ADULT_KEYWORD_REGEX_FILTERS,
  ADULT_TLD_REGEX_FILTER,
  SAFESEARCH_DNR_SPECS,
  applySafeSearchToUrl,
  classifyAdultPageContent,
  hasAdultTld,
  hasCompoundAdultHost,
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

  it('catches unlisted compound adult hostnames and classifies adult page content locally without false positives', () => {
    // Compound hostnames caught without hardcoding
    expect(hasCompoundAdultHost('xanimeporn.com')).toBe(true);
    expect(hasCompoundAdultHost('www.hdporn.net')).toBe(true);
    expect(hasCompoundAdultHost('besthentai.tv')).toBe(true);
    expect(hasCompoundAdultHost('freexxxvideos.org')).toBe(true);
    expect(
      hasExplicitAdultKeyword('https://xanimeporn.com/watch/123'),
    ).toBe(true);

    // Benign compound hosts & milf* words must NOT match
    expect(hasCompoundAdultHost('foodporn.example.com')).toBe(false);
    expect(hasCompoundAdultHost('notporn.com')).toBe(false);
    expect(hasCompoundAdultHost('earthporn.example.org')).toBe(false);
    expect(hasCompoundAdultHost('milford.gov')).toBe(false);
    expect(hasCompoundAdultHost('milfordsound.co.nz')).toBe(false);
    expect(hasCompoundAdultHost('wikipedia.org')).toBe(false);
    expect(hasCompoundAdultHost('localhost')).toBe(false);

    // Compound DNR regex filters stay compact and avoid `milf` substring false positives
    expect(ADULT_COMPOUND_HOST_REGEX_FILTERS.length).toBe(2);
    for (const pattern of ADULT_COMPOUND_HOST_REGEX_FILTERS) {
      expect(pattern.length).toBeLessThan(200);
      expect(pattern).not.toContain('milf');
    }

    // Gaming/news pages with generic mature/restricted meta tags or hardcore/censored words must NOT false-positive
    expect(
      classifyAdultPageContent({
        url: 'https://gaming.example.com/minecraft',
        metaRating: 'mature',
        title: 'Hardcore Minecraft Survival Guide (18+)',
      }).isAdult,
    ).toBe(false);
    expect(
      classifyAdultPageContent({
        url: 'https://press.example.com/archive',
        metaRating: 'restricted',
        bodySample:
          'Historical report comparing censored and uncensored government documents.',
      }).isAdult,
    ).toBe(false);

    // `18+` meta tag now matches properly as `mature_meta_tag` (score 3) and blocks with corroborating signal
    const meta18Only = classifyAdultPageContent({
      url: 'https://rating18.example/',
      metaRating: '18+',
      title: 'Welcome',
    });
    expect(meta18Only.isAdult).toBe(false);
    expect(meta18Only.signals).toContain('mature_meta_tag');
    expect(meta18Only.score).toBe(3);

    const meta18Corroborated = classifyAdultPageContent({
      url: 'https://rating18.example/',
      metaRating: '18+',
      bodySample: 'You must be at least 18 years or older to enter.',
    });
    expect(meta18Corroborated.isAdult).toBe(true);
    expect(meta18Corroborated.signals).toContain('mature_meta_tag');

    // Screenshot case: unlisted domain with explicit title
    const screenshotRes = classifyAdultPageContent({
      url: 'https://randomanime99.example/',
      title: 'X Anime Porn - Watch Hentai Free',
    });
    expect(screenshotRes.isAdult).toBe(true);
    expect(screenshotRes.score).toBeGreaterThanOrEqual(6);

    // RTA-5042 meta tag on completely innocent domain name
    const rtaRes = classifyAdultPageContent({
      url: 'https://pinkcloud99.xyz/',
      title: 'Welcome',
      metaRating: 'RTA-5042-1996-1400-1577-RTA',
    });
    expect(rtaRes.isAdult).toBe(true);
    expect(rtaRes.signals).toContain('rta_meta_tag');

    // Age gate + explicit keyword
    const ageGateRes = classifyAdultPageContent({
      url: 'https://unlisted-gate.example/',
      bodySample:
        'Adult content warning: you must be at least 18 years or older to view these nude galleries.',
    });
    expect(ageGateRes.isAdult).toBe(true);
    expect(ageGateRes.signals).toContain('age_gate');

    // Safe hosts and single-mention articles must NOT false-positive
    expect(
      classifyAdultPageContent({
        url: 'https://en.wikipedia.org/wiki/Pornography',
        title: 'Pornography - Wikipedia',
        metaRating: 'adult',
      }).isAdult,
    ).toBe(false);
    expect(
      classifyAdultPageContent({
        url: 'https://www.webmd.com/sex-relationships/default.htm',
        title: 'Sexual Health',
      }).isAdult,
    ).toBe(false);
    expect(
      classifyAdultPageContent({
        url: 'https://foodblog.example.com/',
        title: 'Best FoodPorn Recipes and Cooking Videos',
      }).isAdult,
    ).toBe(false);
    expect(
      classifyAdultPageContent({
        url: 'https://news.example.com/tech-policy',
        title: 'Lawmakers debate online nsfw moderation rules',
      }).isAdult,
    ).toBe(false);
  });
});
