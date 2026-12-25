import type { AdultContentConfig } from '../types/index.ts';

/**
 * Curated, 100% local-first list of well-known adult/NSFW domains.
 * Stored as bare lowercase hostnames so DNR `requestDomains` matches subdomains.
 */
export const ADULT_BLOCK_DOMAINS: readonly string[] = [
  'pornhub.com',
  'pornhub.org',
  'xvideos.com',
  'xvideos2.com',
  'xvideos3.com',
  'xnxx.com',
  'xnxx2.com',
  'xnxx3.com',
  'xhamster.com',
  'xhamster2.com',
  'xhamster3.com',
  'xhamster19.com',
  'redtube.com',
  'youporn.com',
  'spankbang.com',
  'tube8.com',
  'eporner.com',
  'xtube.com',
  'txxx.com',
  'vporn.com',
  'tnaflix.com',
  'drtuber.com',
  'sunporno.com',
  'beeg.com',
  'motherless.com',
  'hqporner.com',
  'daftsex.com',
  'youjizz.com',
  'jizzbunker.com',
  'nuvid.com',
  'alphaporno.com',
  'porntrex.com',
  'pornone.com',
  'porn.com',
  'pornhd.com',
  'porntube.com',
  'pornhat.com',
  'porndoe.com',
  'porngo.com',
  'porn300.com',
  'sex.com',
  'ixxx.com',
  'goldtits.com',
  'theyarehuge.com',
  'fapello.com',
  'fapvid.com',
  'erome.com',
  'efukt.com',
  'heavy-r.com',
  'thisvid.com',
  'sxyprn.com',
  'anyporn.com',
  'thumbzilla.com',
  'gotporn.com',
  'hclips.com',
  'hdhole.com',
  'ok.xxx',
  '4tube.com',
  'fuq.com',
  'lobstertube.com',
  'chaturbate.com',
  'stripchat.com',
  'bongacams.com',
  'livejasmin.com',
  'cam4.com',
  'camsoda.com',
  'myfreecams.com',
  'flirt4free.com',
  'imlive.com',
  'jerkmate.com',
  'xlovecam.com',
  'camwhores.tv',
  'onlyfans.com',
  'fansly.com',
  'manyvids.com',
  'clips4sale.com',
  'iwantclips.com',
  'loyalfans.com',
  'justfor.fans',
  'brazzers.com',
  'bangbros.com',
  'realitykings.com',
  'naughtyamerica.com',
  'mofos.com',
  'vixen.com',
  'blacked.com',
  'tushy.com',
  'deeper.com',
  'evilangel.com',
  'kink.com',
  'metart.com',
  'digitalplayground.com',
  'twistys.com',
  'adulttime.com',
  'playboyplus.com',
  'penthousegold.com',
  'nhentai.net',
  'e-hentai.org',
  'exhentai.org',
  'hanime.tv',
  'hentaihaven.xxx',
  'hentaifox.com',
  'rule34.xxx',
  'rule34.paheal.net',
  'e621.net',
  'gelbooru.com',
  'danbooru.donmai.us',
  'sankakucomplex.com',
  'fakku.net',
  'hitomi.la',
  'tsumino.com',
  'luscious.net',
  'literotica.com',
  'xnxx.tv',
  'xhamsterlive.com',
  'xhamster.desi',
  'pornhubpremium.com',
  'redgifs.com',
  'scrolller.com',
  'imagefap.com',
  'sexvid.xxx',
  'spankwire.com',
  'keezmovies.com',
  'extremetube.com',
  'slutload.com',
  'empflix.com',
  'faphouse.com',
  'camster.com',
  'adultfriendfinder.com',
  'ashleymadison.com',
  'fetlife.com',
  'missav.com',
  'missav.ws',
  'jable.tv',
  'supjav.com',
  'coomer.su',
  'kemono.su',
  'simpcity.su',
  'erothots.co',
  'mrdeepfakes.com',
  'tubepornclassic.com',
  'vjav.com',
  'javhd.com',
];

const ADULT_DOMAIN_SET: ReadonlySet<string> = new Set(ADULT_BLOCK_DOMAINS);

export const ADULT_BLOCK_TLDS = ['xxx', 'porn', 'sex', 'adult'] as const;
const ADULT_TLD_SET: ReadonlySet<string> = new Set(ADULT_BLOCK_TLDS);

export const ADULT_URL_KEYWORDS = [
  'porn',
  'porno',
  'pornhub',
  'hentai',
  'xvideos',
  'xnxx',
  'xhamster',
  'redtube',
  'youporn',
  'chaturbate',
  'stripchat',
  'bongacams',
  'onlyfans',
  'fansly',
  'spankbang',
  'livejasmin',
  'brazzers',
  'rule34',
  'nhentai',
  'e-hentai',
  'hanime',
  'nsfw',
  'xxx',
  'boob',
  'boobs',
  'tits',
  'titty',
  'titties',
  'milf',
  'blowjob',
  'handjob',
  'cumshot',
  'creampie',
  'gangbang',
  'threesome',
  'bdsm',
  'pussy',
  'dildo',
  'vibrator',
  'fap',
  'masturbate',
  'orgasm',
  'camgirl',
  'sexchat',
  'sextape',
  'sexvideo',
  'sexvideos',
  'bigtits',
  'bigboobs',
  'busty',
  'nude',
  'nudes',
  'naked',
  'hardcore',
  'deepthroat',
  'cuckold',
  'fetish',
  'stripclub',
  'porntube',
  'erotica',
  'horny',
  'slut',
  'whore',
  'anal',
  'shemale',
  'femdom',
  'pegging',
  'fisting',
  'upskirt',
  'ahegao',
  'ecchi',
  'jav',
] as const;

export const ADULT_SEARCH_QUERY_KEYWORDS = [
  'sex',
  'sexy',
  'cock',
  'dick',
  'asshole',
  '18+',
  'r34',
  'lewd',
] as const;

export const ADULT_TLD_REGEX_FILTER =
  '^https?://[^/?#]+\\.(xxx|porn|sex|adult)(:[0-9]+)?(/|\\?|#|$)';

/**
 * Compact RE2-safe unanchored DNR regex chunks (no `.*` prefix) to stay well
 * under Chromium's 2 KB per-rule DFA memory limit.
 */
export const ADULT_KEYWORD_REGEX_FILTERS: readonly string[] = [
  '[^a-z0-9](porn|porno|pornhub|hentai|xvideos|xnxx|xhamster|redtube|youporn|nsfw|xxx|boobs?|tits)([^a-z0-9]|$)',
  '[^a-z0-9](titty|titties|milf|blowjob|handjob|cumshot|creampie|gangbang|threesome|bdsm|pussy|dildo)([^a-z0-9]|$)',
  '[^a-z0-9](chaturbate|stripchat|bongacams|onlyfans|fansly|spankbang|livejasmin|brazzers|rule34|nhentai|e-hentai|hanime)([^a-z0-9]|$)',
  '[^a-z0-9](vibrator|fap|masturbate|orgasm|camgirl|sexchat|sextape|sexvideos?|bigtits|bigboobs|busty|nudes?)([^a-z0-9]|$)',
  '[^a-z0-9](naked|hardcore|deepthroat|cuckold|fetish|stripclub|porntube|erotica|horny|slut|whore|anal)([^a-z0-9]|$)',
  '[^a-z0-9](shemale|femdom|pegging|fisting|upskirt|ahegao|ecchi|jav)([^a-z0-9]|$)',
];

/**
 * Primary RE2-safe adult keyword regex kept for backwards compatibility.
 */
export const ADULT_KEYWORD_REGEX_FILTER = ADULT_KEYWORD_REGEX_FILTERS[0]!;

const ADULT_KEYWORD_BOUNDARY_RE = new RegExp(
  `(?:^|[^a-z0-9])(${ADULT_URL_KEYWORDS.join('|')})(?:[^a-z0-9]|$)`,
  'i',
);

const ADULT_BRAND_MIRROR_RE =
  /(?:^|[^a-z0-9])(xnxx|xvideos|xhamster|pornhub|redtube|youporn|spankbang)\d+(?:[^a-z0-9]|$)/i;

const ADULT_SEARCH_QUERY_BOUNDARY_RE = new RegExp(
  `(?:^|[^a-z0-9])(${ADULT_SEARCH_QUERY_KEYWORDS.filter((k) => k !== '18+')
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})(?:[^a-z0-9]|$)`,
  'i',
);

const SEARCH_QUERY_PARAMS = [
  'q',
  'p',
  'text',
  'query',
  'wd',
  'search_query',
  'k',
] as const;

const SEARCH_ENGINE_HOSTS = [
  'bing.com',
  'duckduckgo.com',
  'search.yahoo.com',
  'search.brave.com',
  'ecosia.org',
  'startpage.com',
  'youtube.com',
  'reddit.com',
  'x.com',
] as const;

export interface SafeSearchDnrSpec {
  id: string;
  urlFilter: string;
  paramKey: string;
  paramValue: string;
}

export const SAFESEARCH_DNR_SPECS: readonly SafeSearchDnrSpec[] = [
  {
    id: 'google',
    urlFilter: '||google.com/search',
    paramKey: 'safe',
    paramValue: 'active',
  },
  {
    id: 'bing',
    urlFilter: '||bing.com/search',
    paramKey: 'adlt',
    paramValue: 'strict',
  },
  {
    id: 'duckduckgo',
    urlFilter: '||duckduckgo.com/?',
    paramKey: 'kp',
    paramValue: '1',
  },
  {
    id: 'yahoo',
    urlFilter: '||search.yahoo.com/search',
    paramKey: 'vm',
    paramValue: 'r',
  },
  {
    id: 'yandex',
    urlFilter: '||yandex.com/search',
    paramKey: 'family',
    paramValue: 'yes',
  },
  {
    id: 'google-in',
    urlFilter: '||google.co.in/search',
    paramKey: 'safe',
    paramValue: 'active',
  },
  {
    id: 'google-uk',
    urlFilter: '||google.co.uk/search',
    paramKey: 'safe',
    paramValue: 'active',
  },
  {
    id: 'brave',
    urlFilter: '||search.brave.com/search',
    paramKey: 'safesearch',
    paramValue: 'strict',
  },
];

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '::1'
  );
}

function isGoogleDomain(host: string): boolean {
  const bare = host.replace(/^www\./, '');
  return /^google\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(bare);
}

function isYandexDomain(host: string): boolean {
  const bare = host.replace(/^www\./, '');
  return /^yandex\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(bare);
}

function isSearchEngineHost(host: string): boolean {
  const bare = host.replace(/^www\./, '');
  if (isGoogleDomain(bare) || isYandexDomain(bare)) return true;
  return SEARCH_ENGINE_HOSTS.some(
    (entry) => bare === entry || bare.endsWith(`.${entry}`),
  );
}

/**
 * Checks whether `hostname` matches the built-in adult/NSFW domain list
 * (exact match or subdomain).
 */
export function isAdultDomain(hostname: string): boolean {
  const bare = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!bare) return false;
  if (ADULT_DOMAIN_SET.has(bare)) return true;

  const parts = bare.split('.');
  for (let i = 1; i < parts.length - 1; i += 1) {
    const suffix = parts.slice(i).join('.');
    if (ADULT_DOMAIN_SET.has(suffix)) return true;
  }
  return false;
}

/**
 * Checks whether `hostname` ends with a dedicated adult TLD (`.xxx`, `.porn`,
 * `.sex`, `.adult`).
 */
export function hasAdultTld(hostname: string): boolean {
  const bare = hostname.trim().toLowerCase().replace(/\.+$/, '');
  const dotIdx = bare.lastIndexOf('.');
  if (dotIdx < 0) return false;
  const tld = bare.slice(dotIdx + 1);
  return ADULT_TLD_SET.has(tld);
}

function matchesSearchQueryExplicitTerms(parsed: URL): boolean {
  if (!isSearchEngineHost(parsed.hostname.toLowerCase())) {
    return false;
  }
  for (const param of SEARCH_QUERY_PARAMS) {
    const value = parsed.searchParams.get(param);
    if (!value) continue;
    const normalized = value.trim();
    if (!normalized) continue;
    if (
      /(?:^|[^a-z0-9])18\+(?:\s|$)/i.test(normalized) ||
      ADULT_SEARCH_QUERY_BOUNDARY_RE.test(normalized)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether an `http:`/`https:` URL contains an explicit NSFW keyword on
 * non-alphanumeric boundaries so normal words (e.g. `essex`, `sussex`,
 * `scunthorpe`, `dickens`, `cocktail`, `sexism`) never false-positive.
 */
export function hasExplicitAdultKeyword(urlStr: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  let decodedSearch = parsed.search;
  try {
    decodedSearch = decodeURIComponent(parsed.search);
  } catch {
    // Keep raw search when percent-encoding is malformed.
  }

  const haystack = `${parsed.hostname}${parsed.pathname}${decodedSearch}`;
  if (
    ADULT_KEYWORD_BOUNDARY_RE.test(haystack) ||
    ADULT_BRAND_MIRROR_RE.test(parsed.hostname)
  ) {
    return true;
  }

  return matchesSearchQueryExplicitTerms(parsed);
}

/**
 * Rewrites supported search engine URLs to enforce strict SafeSearch params.
 * Returns `null` when SafeSearch is disabled, the URL is not a supported
 * search page, or the strict SafeSearch parameter is already present.
 */
export function applySafeSearchToUrl(
  urlStr: string,
  config: AdultContentConfig | undefined,
): string | null {
  if (!config?.enabled || !config.enforceSafeSearch) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname.toLowerCase();

  let paramKey: string | null = null;
  let paramValue: string | null = null;

  if (isGoogleDomain(host) && path.startsWith('/search')) {
    paramKey = 'safe';
    paramValue = 'active';
  } else if (host === 'bing.com' && path.startsWith('/search')) {
    paramKey = 'adlt';
    paramValue = 'strict';
  } else if (host === 'duckduckgo.com' && (parsed.searchParams.has('q') || path === '/')) {
    if (!parsed.searchParams.has('q')) return null;
    paramKey = 'kp';
    paramValue = '1';
  } else if (host === 'search.yahoo.com' && path.startsWith('/search')) {
    paramKey = 'vm';
    paramValue = 'r';
  } else if (isYandexDomain(host) && path.startsWith('/search')) {
    paramKey = 'family';
    paramValue = 'yes';
  } else if (host === 'search.brave.com' && path.startsWith('/search')) {
    paramKey = 'safesearch';
    paramValue = 'strict';
  }

  if (!paramKey || !paramValue) {
    return null;
  }

  if (parsed.searchParams.get(paramKey) === paramValue) {
    return null;
  }

  parsed.searchParams.set(paramKey, paramValue);
  return parsed.toString();
}

export type AdultContentMatch =
  | { matched: false }
  | { matched: true; matchType: 'domain' | 'tld' | 'keyword' };

/**
 * Evaluates a URL against the active Adult Content Blocking configuration.
 * Non-`http(s)` and loopback (`localhost`, `127.0.0.1`, `[::1]`) URLs are
 * always ignored.
 */
export function matchAdultContentUrl(
  urlStr: string,
  config: AdultContentConfig | undefined,
): AdultContentMatch {
  if (!config?.enabled) {
    return { matched: false };
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { matched: false };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { matched: false };
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!host || isLoopbackHost(host)) {
    return { matched: false };
  }

  if (config.blockAdultDomains && isAdultDomain(host)) {
    return { matched: true, matchType: 'domain' };
  }

  if (config.blockAdultTlds && hasAdultTld(host)) {
    return { matched: true, matchType: 'tld' };
  }

  if (config.blockExplicitKeywords && hasExplicitAdultKeyword(urlStr)) {
    return { matched: true, matchType: 'keyword' };
  }

  return { matched: false };
}
