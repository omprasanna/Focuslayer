import type { AdultContentConfig } from '../types/index.ts';

/**
 * Curated, 100% local-first list of well-known adult/NSFW domains.
 * Stored as bare lowercase hostnames so DNR `requestDomains` matches subdomains.
 */
export const ADULT_BLOCK_DOMAINS: readonly string[] = [
  'pornhub.com',
  'xvideos.com',
  'xnxx.com',
  'xhamster.com',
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
  'rule34.xxx',
  'rule34.paheal.net',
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
];

const ADULT_DOMAIN_SET: ReadonlySet<string> = new Set(ADULT_BLOCK_DOMAINS);

export const ADULT_BLOCK_TLDS = ['xxx', 'porn', 'sex', 'adult'] as const;
const ADULT_TLD_SET: ReadonlySet<string> = new Set(ADULT_BLOCK_TLDS);

export const ADULT_URL_KEYWORDS = [
  'porn',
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
] as const;

export const ADULT_TLD_REGEX_FILTER =
  '^https?://[^/?#]+\\.(xxx|porn|sex|adult)(:[0-9]+)?(/|\\?|#|$)';

export const ADULT_KEYWORD_REGEX_FILTER =
  '^https?://(.*[./?&=_+-])?(porn|hentai|xvideos|xnxx|xhamster|redtube|youporn|chaturbate|stripchat|bongacams|onlyfans|fansly|spankbang|livejasmin|brazzers|rule34|nhentai|e-hentai|hanime|nsfw)([./?&=_+-]|$)';

const ADULT_KEYWORD_BOUNDARY_RE = new RegExp(
  `(?:^|[^a-z0-9])(${ADULT_URL_KEYWORDS.join('|')})(?:[^a-z0-9]|$)`,
  'i',
);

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
];

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    hostname === '::1'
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

/**
 * Checks whether an `http:`/`https:` URL contains an explicit NSFW keyword on
 * non-alphanumeric boundaries so normal words (e.g. `essex`, `sussex`,
 * `scunthorpe`) never false-positive.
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
  return ADULT_KEYWORD_BOUNDARY_RE.test(haystack);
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
