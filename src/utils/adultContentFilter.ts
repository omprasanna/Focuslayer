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

/**
 * High-precision explicit stems that frequently appear concatenated inside
 * unlisted adult hostnames (e.g., `xanimeporn.com`, `besthentai.tv`).
 */
export const ADULT_COMPOUND_HOST_STEMS = [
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
  'hanime',
  'blowjob',
  'handjob',
  'cumshot',
  'creampie',
  'gangbang',
  'pussy',
  'dildo',
  'camgirl',
  'sexchat',
  'sextape',
  'sexvid',
  'bigtits',
  'bigboobs',
  'fapello',
  'redgifs',
  'pornhub',
  'erome',
  'bdsm',
  'deepthroat',
  'cuckold',
  'pegging',
  'fisting',
  'shemale',
  'femdom',
  'ahegao',
  'nsfw',
  'xxx',
] as const;

export const BENIGN_COMPOUND_WORDS = [
  'foodporn',
  'earthporn',
  'designporn',
  'mapporn',
  'bookporn',
  'carporn',
  'wordporn',
  'spaceporn',
  'natureporn',
  'cityporn',
  'artporn',
  'historyporn',
  'powerwashingporn',
  'notporn',
] as const;

const BENIGN_COMPOUND_WORD_RE = new RegExp(
  `(${BENIGN_COMPOUND_WORDS.join('|')})`,
  'gi',
);

const ADULT_COMPOUND_HOST_RE = new RegExp(
  `(${ADULT_COMPOUND_HOST_STEMS.join('|')})`,
  'i',
);

export const ADULT_SAFE_EXCLUDED_DOMAINS: readonly string[] = [
  'localhost',
  '127.0.0.1',
  'reddit.com',
  'wikipedia.org',
  'wikimedia.org',
  'github.com',
  'gitlab.com',
  'stackoverflow.com',
  'google.com',
  'google.co.in',
  'google.co.uk',
  'bing.com',
  'duckduckgo.com',
  'youtube.com',
  'foodporn.com',
  'earthporn.com',
  'designporn.com',
  'mapporn.com',
  'bookporn.com',
  'carporn.com',
  'wordporn.com',
  'spaceporn.com',
  'natureporn.com',
  'cityporn.com',
  'artporn.com',
  'historyporn.com',
  'notporn.com',
];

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
 * Compact RE2-safe DNR patterns matching concatenated adult stems inside
 * unlisted hostnames (e.g., `xanimeporn.com`, `besthentai.tv`).
 */
export const ADULT_COMPOUND_HOST_REGEX_FILTERS: readonly string[] = [
  '^https?://[^/?#]*(porn|hentai|xvideos|xnxx|xhamster|redtube|youporn|chaturbate|stripchat|onlyfans|spankbang|brazzers)',
  '^https?://[^/?#]*(rule34|nhentai|hanime|blowjob|cumshot|creampie|gangbang|pussy|camgirl|sexchat|sextape|sexvid|bigtits|bigboobs|fapello|nsfw|xxx)',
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

const SAFE_CONTENT_SCAN_HOSTS = [
  'wikipedia.org',
  'wikimedia.org',
  'britannica.com',
  'github.com',
  'gitlab.com',
  'stackoverflow.com',
  'developer.mozilla.org',
  'npmjs.com',
  'webmd.com',
  'mayoclinic.org',
  'nih.gov',
  'cdc.gov',
  'who.int',
  'bbc.com',
  'bbc.co.uk',
  'nytimes.com',
  'reuters.com',
  'theguardian.com',
  'apnews.com',
  'cnn.com',
  'amazon.com',
  'ebay.com',
  'linkedin.com',
  'youtube.com',
  'x.com',
  'facebook.com',
  'instagram.com',
  'tiktok.com',
  'reddit.com',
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

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  if (
    isLoopbackHost(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.localhost')
  ) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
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

export function isSafeContentScanHost(host: string): boolean {
  const bare = host.replace(/^www\./, '');
  if (isGoogleDomain(bare) || isYandexDomain(bare)) return true;
  return SAFE_CONTENT_SCAN_HOSTS.some(
    (entry) => bare === entry || bare.endsWith(`.${entry}`),
  );
}

function stripBenignCompoundWords(text: string): string {
  return text.replace(BENIGN_COMPOUND_WORD_RE, ' ');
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
 * Checks whether `hostname` contains a concatenated high-precision adult stem
 * (e.g., `xanimeporn.com`, `besthentai.tv`) while ignoring benign `*porn`
 * compounds like `foodporn`, `earthporn`, and `notporn`.
 */
export function hasCompoundAdultHost(hostname: string): boolean {
  const bare = hostname.trim().toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
  if (!bare || isPrivateOrLoopbackHost(bare) || isSafeContentScanHost(bare)) {
    return false;
  }
  const cleaned = stripBenignCompoundWords(bare);
  return ADULT_COMPOUND_HOST_RE.test(cleaned);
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
 * non-alphanumeric boundaries or concatenated inside an unlisted adult hostname
 * (e.g., `xanimeporn.com`) while avoiding ordinary false positives.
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
    ADULT_BRAND_MIRROR_RE.test(parsed.hostname) ||
    hasCompoundAdultHost(parsed.hostname)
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
  } else if (
    host === 'duckduckgo.com' &&
    (parsed.searchParams.has('q') || path === '/')
  ) {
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

export interface AdultPageClassificationInput {
  url: string;
  title?: string;
  metaRating?: string;
  metaDescription?: string;
  metaKeywords?: string;
  headings?: string;
  bodySample?: string;
}

export interface AdultPageClassificationResult {
  isAdult: boolean;
  score: number;
  signals: string[];
}

const RTA_STRICT_META_RE =
  /(?:^|[^a-z0-9])(rta-5042|adult|explicit)(?:[^a-z0-9]|$)/i;
const MATURE_META_RE =
  /(?:^|[^a-z0-9])(mature|restricted|18\+)(?:[^a-z0-9]|$)/i;

const AGE_GATE_PHRASES: readonly RegExp[] = [
  /must be at least 18/i,
  /contains sexually explicit/i,
  /adult content warning/i,
  /enter only if you are over 18/i,
  /18 years or older/i,
  /rta-5042/i,
];

const STRONG_EXPLICIT_TERMS: readonly string[] = [
  'porn',
  'porno',
  'pornography',
  'hentai',
  'xxx',
  'xvideos',
  'xnxx',
  'xhamster',
  'pornhub',
  'chaturbate',
  'stripchat',
  'onlyfans',
  'milf',
  'blowjob',
  'handjob',
  'cumshot',
  'creampie',
  'gangbang',
  'pussy',
  'bdsm',
  'camgirl',
  'sexchat',
  'sextape',
  'nsfw',
  'deepthroat',
  'erotica',
  'hardcore porn',
  'hardcore sex',
  'ahegao',
  'ecchi',
  'free porn',
  'hd porn',
  'watch hentai',
  'porn videos',
  'sex videos',
  'adult videos',
  'big tits',
  'big boobs',
  'live sex',
  'free sex',
];

const MEDIUM_EXPLICIT_TERMS: readonly string[] = [
  'boobs',
  'tits',
  'nude',
  'nudes',
  'naked',
  'busty',
  'horny',
  'threesome',
  'orgasm',
  'anal',
  'dildo',
  'vibrator',
  'fetish',
  'uncensored',
  '18+',
  'adults only',
  'live cams',
  'webcam models',
  'adult entertainment',
];

function escapeTermRegex(term: string): RegExp {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (term === '18+') {
    return /(?:^|[^a-z0-9])18\+(?:\s|$|[^a-z0-9])/i;
  }
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`, 'i');
}

const STRONG_TERM_REGEXES = STRONG_EXPLICIT_TERMS.map((term) => ({
  term,
  re: escapeTermRegex(term),
}));

const MEDIUM_TERM_REGEXES = MEDIUM_EXPLICIT_TERMS.map((term) => ({
  term,
  re: escapeTermRegex(term),
}));

/**
 * Pure, 100% local page-content classifier that detects unlisted adult sites
 * from RTA meta tags, explicit age-gate notices, `<title>`, headings, and
 * sampled visible text. Runs in <1ms with zero network requests.
 */
export function classifyAdultPageContent(
  input: AdultPageClassificationInput,
): AdultPageClassificationResult {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return { isAdult: false, score: 0, signals: [] };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { isAdult: false, score: 0, signals: [] };
  }

  const host = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!host || isPrivateOrLoopbackHost(host) || isSafeContentScanHost(host)) {
    return { isAdult: false, score: 0, signals: [] };
  }

  let score = 0;
  const signals: string[] = [];

  if (input.metaRating) {
    if (RTA_STRICT_META_RE.test(input.metaRating)) {
      score += 10;
      signals.push('rta_meta_tag');
    } else if (MATURE_META_RE.test(input.metaRating)) {
      score += 3;
      signals.push('mature_meta_tag');
    }
  }

  const titleAndHeadings = stripBenignCompoundWords(
    `${input.title ?? ''} ${input.headings ?? ''}`,
  );
  const fullText = stripBenignCompoundWords(
    [
      input.title ?? '',
      input.metaDescription ?? '',
      input.metaKeywords ?? '',
      input.headings ?? '',
      (input.bodySample ?? '').slice(0, 2000),
    ].join(' '),
  );

  if (fullText.trim()) {
    if (AGE_GATE_PHRASES.some((re) => re.test(fullText))) {
      score += 5;
      signals.push('age_gate');
    }

    for (const { term, re } of STRONG_TERM_REGEXES) {
      if (re.test(fullText)) {
        const inPrimary = re.test(titleAndHeadings);
        score += inPrimary ? 5 : 4;
        if (signals.length < 10) {
          signals.push(`strong:${term}`);
        }
      }
    }

    for (const { term, re } of MEDIUM_TERM_REGEXES) {
      if (re.test(fullText)) {
        score += 2;
        if (signals.length < 10) {
          signals.push(`medium:${term}`);
        }
      }
    }
  }

  return {
    isAdult: score >= 6,
    score,
    signals,
  };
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
