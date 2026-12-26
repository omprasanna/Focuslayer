export const THREAT_CATEGORIES = [
  'phishing',
  'malware',
  'cryptominer',
  'scam',
] as const;
export type ThreatCategory = (typeof THREAT_CATEGORIES)[number];

export const THREAT_SEVERITIES = ['high', 'medium'] as const;
export type ThreatSeverity = (typeof THREAT_SEVERITIES)[number];

export type ThreatRuleId =
  | 'catalog_domain'
  | 'catalog_url'
  | 'browser_interstitial'
  | 'userinfo_spoof'
  | 'punycode_homograph'
  | 'brand_impersonation'
  | 'ip_credential_lure'
  | 'suspicious_download'
  | 'scam_pattern';

export interface ThreatUrlRule {
  domain: string;
  pathPrefix: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  label: string;
}

export interface ThreatCatalogEntry {
  domain: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  label: string;
}

export interface ThreatProtectionFilterConfig {
  enabled: boolean;
  blockPhishing: boolean;
  blockMalware: boolean;
  blockCryptominers: boolean;
  blockScams: boolean;
  enableHeuristics: boolean;
}

export interface ThreatMatchResult {
  domain: string;
  category: ThreatCategory;
  severity: ThreatSeverity;
  rule: ThreatRuleId;
  label: string;
  sanitizedUrl: string;
}

/**
 * Curated, deduplicated local-first catalog of known phishing, malware,
 * browser cryptojacking, and scam domains (plus safe synthetic `.focuslayer.test`
 * and official browser test domains for local verification).
 */
export const KNOWN_PHISHING_DOMAINS: readonly string[] = [
  'phishing.focuslayer.test',
  'login-verify-paypal.com',
  'paypal-security-update.com',
  'appleid-verification-alert.com',
  'signin-microsoftonline-secure.com',
  'google-account-recovery-check.com',
  'amazon-billing-verify.com',
  'netflix-payment-update-alert.com',
  'chase-secure-login-verify.com',
  'coinbase-wallet-restore.com',
  'metamask-seed-verify.com',
  'binance-account-unlock.com',
  'dhl-parcel-redelivery-fee.com',
  'usps-tracking-confirm-address.com',
  'steam-community-trade-offer.com',
  'discord-nitro-claim-gift.com',
  'facebook-meta-appeal-center.com',
  'instagram-copyright-verify.com',
  'wellsfargo-alert-verify.com',
];

export const KNOWN_MALWARE_DOMAINS: readonly string[] = [
  'malware.focuslayer.test',
  'malware.testing.google.test',
  'wicar.org',
  'amtso.eicar.org',
  'secure-browser-update-installer.com',
  'flashplayer-update-download.com',
  'windows-defender-fix-tool.com',
  'free-cracked-software-hub.com',
  'keygen-patch-mirror.com',
  'android-apk-mod-drop.com',
  'pdf-viewer-installer-pro.com',
  'codec-pack-required-update.com',
  'chrome-critical-patch-setup.com',
  'system-optimizer-cleaner-setup.com',
  'driver-updater-express-dl.com',
  'trojan-drop-mirror.example',
  'ransomware-c2-test.invalid',
  'exploit-kit-landing.invalid',
];

export const KNOWN_CRYPTOMINER_DOMAINS: readonly string[] = [
  'cryptominer.focuslayer.test',
  'coinhive.com',
  'coin-hive.com',
  'authedmine.com',
  'cryptoloot.pro',
  'crypto-loot.com',
  'minero.cc',
  'jsecoin.com',
  'webminepool.com',
  'webmine.cz',
  'mineralt.io',
  'monerominer.rocks',
  'coinimp.com',
  'browsermine.com',
  'cnhv.co',
  '2giga.link',
  'ppoi.org',
  'deepminer.net',
  'cryptonoter.com',
  'minemytraffic.com',
  'afminer.com',
  'coinerra.com',
];

export const KNOWN_SCAM_DOMAINS: readonly string[] = [
  'scam.focuslayer.test',
  'microsoft-support-helpline-alert.com',
  'apple-security-warning-call.com',
  'free-iphone-winner-claim-now.com',
  'crypto-doubler-giveaway-live.com',
  'elon-btc-giveaway-event.com',
  'urgent-tax-refund-claim-portal.com',
  'sweepstakes-prize-winner-verify.com',
  'norton-renewal-cancel-desk.com',
  'mcafee-invoice-dispute-center.com',
  'geek-squad-billing-support-call.com',
  'lottery-jackpot-claim-notice.com',
  'investment-guaranteed-roi-desk.com',
  'instant-loan-approval-fee.com',
  'virus-detected-clean-pc-now.com',
];

function buildCatalogMap(): ReadonlyMap<string, ThreatCatalogEntry> {
  const map = new Map<string, ThreatCatalogEntry>();
  const addGroup = (
    domains: readonly string[],
    category: ThreatCategory,
    severity: ThreatSeverity,
    label: string,
  ) => {
    for (const raw of domains) {
      const domain = raw.trim().toLowerCase().replace(/\.+$/, '');
      if (domain && !map.has(domain)) {
        map.set(domain, { domain, category, severity, label });
      }
    }
  };

  addGroup(
    KNOWN_PHISHING_DOMAINS,
    'phishing',
    'high',
    'Known phishing domain',
  );
  addGroup(KNOWN_MALWARE_DOMAINS, 'malware', 'high', 'Known malware domain');
  addGroup(
    KNOWN_CRYPTOMINER_DOMAINS,
    'cryptominer',
    'high',
    'Known browser cryptominer domain',
  );
  addGroup(KNOWN_SCAM_DOMAINS, 'scam', 'medium', 'Known scam domain');
  return map;
}

export const THREAT_CATALOG_MAP: ReadonlyMap<string, ThreatCatalogEntry> =
  buildCatalogMap();

export const THREAT_BLOCK_DOMAINS: readonly string[] = [
  ...THREAT_CATALOG_MAP.keys(),
];

/**
 * Path-specific rules for official browser security testgrounds so threat
 * demo pages are blocked while the testground root index pages remain usable.
 */
export const KNOWN_THREAT_URL_RULES: readonly ThreatUrlRule[] = [
  {
    domain: 'demo.smartscreen.msft.net',
    pathPrefix: '/phishingdemo.html',
    category: 'phishing',
    severity: 'high',
    label: 'Known phishing test page (SmartScreen)',
  },
  {
    domain: 'demo.smartscreen.msft.net',
    pathPrefix: '/malwaredemo.html',
    category: 'malware',
    severity: 'high',
    label: 'Known malware test page (SmartScreen)',
  },
  {
    domain: 'demo.smartscreen.msft.net',
    pathPrefix: '/exploitdemo.html',
    category: 'malware',
    severity: 'high',
    label: 'Known exploit test page (SmartScreen)',
  },
  {
    domain: 'demo.smartscreen.msft.net',
    pathPrefix: '/puademo.html',
    category: 'scam',
    severity: 'medium',
    label: 'Known potentially unwanted app test page (SmartScreen)',
  },
  {
    domain: 'testsafebrowsing.appspot.com',
    pathPrefix: '/s/phishing.html',
    category: 'phishing',
    severity: 'high',
    label: 'Known phishing test page (Safe Browsing)',
  },
  {
    domain: 'testsafebrowsing.appspot.com',
    pathPrefix: '/s/malware.html',
    category: 'malware',
    severity: 'high',
    label: 'Known malware test page (Safe Browsing)',
  },
  {
    domain: 'testsafebrowsing.appspot.com',
    pathPrefix: '/s/unwanted.html',
    category: 'scam',
    severity: 'medium',
    label: 'Known unwanted software test page (Safe Browsing)',
  },
  {
    domain: 'itisatrap.org',
    pathPrefix: '/firefox/its-a-trap.html',
    category: 'phishing',
    severity: 'high',
    label: 'Known phishing test page (Firefox Safe Browsing)',
  },
  {
    domain: 'itisatrap.org',
    pathPrefix: '/firefox/its-an-attack.html',
    category: 'malware',
    severity: 'high',
    label: 'Known attack test page (Firefox Safe Browsing)',
  },
  {
    domain: 'itisatrap.org',
    pathPrefix: '/firefox/unwanted.html',
    category: 'scam',
    severity: 'medium',
    label: 'Known unwanted software test page (Firefox Safe Browsing)',
  },
];

const BROWSER_INTERSTITIAL_PATTERNS: ReadonlyArray<{
  re: RegExp;
  category: ThreatCategory;
}> = [
  // Edge SmartScreen
  { re: /^reported unsafe site(?::\s*navigation blocked)?!?$/i, category: 'phishing' },
  // Chrome Safe Browsing
  { re: /^deceptive site ahead!?$/i, category: 'phishing' },
  { re: /^the site ahead contains malware!?$/i, category: 'malware' },
  { re: /^the site ahead contains harmful programs!?$/i, category: 'malware' },
  { re: /^dangerous site!?$/i, category: 'phishing' },
  // Firefox Safe Browsing
  { re: /^suspected attack site!?$/i, category: 'malware' },
  { re: /^reported attack page!?$/i, category: 'malware' },
  { re: /^suspected unwanted software site!?$/i, category: 'scam' },
  { re: /^suspected deceptive site!?$/i, category: 'phishing' },
  { re: /^suspected phishing site!?$/i, category: 'phishing' },
  { re: /^deceptive site!$/i, category: 'phishing' },
];

const DEFAULT_FILTER_CONFIG: ThreatProtectionFilterConfig = {
  enabled: true,
  blockPhishing: true,
  blockMalware: true,
  blockCryptominers: true,
  blockScams: true,
  enableHeuristics: true,
};

const OFFICIAL_BRAND_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  paypal: ['paypal.com', 'paypalobjects.com'],
  apple: ['apple.com', 'icloud.com'],
  microsoft: [
    'microsoft.com',
    'microsoftonline.com',
    'live.com',
    'outlook.com',
    'office.com',
  ],
  google: ['google.com', 'googleapis.com', 'googleusercontent.com', 'youtube.com'],
  amazon: ['amazon.com', 'aws.amazon.com', 'media-amazon.com'],
  netflix: ['netflix.com'],
  facebook: ['facebook.com', 'fb.com', 'meta.com'],
  instagram: ['instagram.com'],
  coinbase: ['coinbase.com'],
  metamask: ['metamask.io'],
  binance: ['binance.com', 'binance.us'],
  chase: ['chase.com'],
  wellsfargo: ['wellsfargo.com'],
  steam: ['steampowered.com', 'steamcommunity.com'],
  discord: ['discord.com', 'discordapp.com'],
};

const DEV_AND_REFERENCE_HOSTS: readonly string[] = [
  'github.com',
  'gitlab.com',
  'bitbucket.org',
  'npmjs.com',
  'stackoverflow.com',
  'stackexchange.com',
  'wikipedia.org',
  'wikimedia.org',
  'mozilla.org',
  'reddit.com',
  'medium.com',
  'dev.to',
  'hackernews.com',
  'news.ycombinator.com',
  'localhost',
];

const TYPOSQUAT_PATTERNS: ReadonlyArray<{ pattern: RegExp; brand: string }> = [
  { pattern: /(^|[.-])paypa1([.-]|$)/i, brand: 'PayPal' },
  { pattern: /(^|[.-])app1e([.-]|$)/i, brand: 'Apple' },
  { pattern: /(^|[.-])micr0soft([.-]|$)/i, brand: 'Microsoft' },
  { pattern: /(^|[.-])amaz0n([.-]|$)/i, brand: 'Amazon' },
  { pattern: /(^|[.-])g00gle([.-]|$)/i, brand: 'Google' },
  { pattern: /(^|[.-])netf1ix([.-]|$)/i, brand: 'Netflix' },
  { pattern: /(^|[.-])faceb00k([.-]|$)/i, brand: 'Facebook' },
  { pattern: /(^|[.-])c0inbase([.-]|$)/i, brand: 'Coinbase' },
  { pattern: /(^|[.-])metam4sk([.-]|$)/i, brand: 'MetaMask' },
];

const AUTH_LURE_TOKENS =
  /(login|signin|sign-in|verify|verification|secure|security|account|update|billing|payment|password|credential|recovery|wallet|seed|unlock|appeal|suspend|confirm)/i;

const BRAND_STEMS = Object.keys(OFFICIAL_BRAND_DOMAINS);

const HIGH_RISK_EXT_REGEX = /\.(exe|scr|msi|bat|cmd|vbs|ps1)$/i;
const DOWNLOAD_LURE_REGEX =
  /(fake[-_]?update|flash[-_]?player|chrome[-_]?update|browser[-_]?update|critical[-_]?patch|keygen|crack|warez|trojan|ransom|antivirus[-_]?setup|defender[-_]?fix|virus[-_]?remover)/i;

const SCAM_SIGNATURE_REGEX =
  /(your[-_ ]?(pc|computer|device|mac|iphone|windows)[-_ ]?(is[-_ ]?)?(infected|hacked|locked)|virus[-_ ]?detected|tech[-_ ]?support[-_ ]?(call|alert|desk|helpline)|call[-_ ]?(microsoft|apple|norton|mcafee)[-_ ]?support|crypto[-_ ]?(doubler|giveaway)|double[-_ ]?your[-_ ]?(btc|eth|crypto)|claim[-_ ]?(free[-_ ]?)?(iphone|prize|jackpot|gift[-_ ]?card|nitro))/i;

function normalizeBareHost(rawHost: string): string {
  return rawHost
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/:\d+$/, '')
    .replace(/\.+$/, '')
    .replace(/^www\./, '');
}

function isDomainOrSubdomain(host: string, target: string): boolean {
  return host === target || host.endsWith(`.${target}`);
}

/**
 * Returns `true` for loopback, RFC1918 private LAN IPv4 addresses, IPv6
 * loopback/ULA, and `.local` hostnames so local dev servers are never flagged.
 */
export function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = normalizeBareHost(rawHost);
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4Match) return false;
  const a = Number(ipv4Match[1]);
  const b = Number(ipv4Match[2]);
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

function isPublicIpv4Host(rawHost: string): boolean {
  const host = normalizeBareHost(rawHost);
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4Match) return false;
  const octets = [
    Number(ipv4Match[1]),
    Number(ipv4Match[2]),
    Number(ipv4Match[3]),
    Number(ipv4Match[4]),
  ];
  if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) return false;
  return !isPrivateOrLoopbackHost(host);
}

/**
 * Walks parent labels of `rawHost` to find a matching curated threat domain.
 */
export function lookupThreatDomain(rawHost: string): ThreatCatalogEntry | null {
  const host = normalizeBareHost(rawHost);
  if (!host || !host.includes('.')) return null;

  const labels = host.split('.');
  for (let i = 0; i <= labels.length - 2; i += 1) {
    const candidate = labels.slice(i).join('.');
    const found = THREAT_CATALOG_MAP.get(candidate);
    if (found) return found;
  }
  return null;
}

/**
 * Matches an `http(s)` URL against path-specific known threat test/demo URLs.
 */
export function lookupThreatUrlRule(urlStr: string): ThreatUrlRule | null {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  const host = normalizeBareHost(parsed.hostname);
  const path = parsed.pathname.toLowerCase();
  if (!host) return null;

  for (const rule of KNOWN_THREAT_URL_RULES) {
    if (
      isDomainOrSubdomain(host, rule.domain) &&
      path.startsWith(rule.pathPrefix.toLowerCase())
    ) {
      return rule;
    }
  }
  return null;
}

/**
 * Detects browser-native SmartScreen / Safe Browsing threat interstitials from
 * a tab's URL and page title so zero-day threats blocked by the browser itself
 * are still logged in FocusLayer's Blocked Threat Monitoring.
 */
export function detectBrowserThreatInterstitial(
  urlStr: string,
  title: string,
): ThreatMatchResult | null {
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = normalizeBareHost(parsed.hostname);
  if (!host || isPrivateOrLoopbackHost(host)) {
    return null;
  }

  for (const entry of BROWSER_INTERSTITIAL_PATTERNS) {
    if (entry.re.test(cleanTitle)) {
      return {
        domain: host,
        category: entry.category,
        severity: 'high',
        rule: 'browser_interstitial',
        label: 'Blocked by browser threat warning (SmartScreen / Safe Browsing)',
        sanitizedUrl: sanitizeThreatUrl(urlStr),
      };
    }
  }
  return null;
}

/**
 * Strips query parameters, hashes, and credentials from a URL so stored local
 * threat logs never persist sensitive tokens or PII.
 */
export function sanitizeThreatUrl(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return urlStr.slice(0, 200);
    }
    return `${parsed.origin}${parsed.pathname}`.slice(0, 300);
  } catch {
    return urlStr.split(/[?#]/)[0]?.slice(0, 300) ?? '';
  }
}

function isCategoryEnabled(
  category: ThreatCategory,
  config: ThreatProtectionFilterConfig,
): boolean {
  switch (category) {
    case 'phishing':
      return config.blockPhishing;
    case 'malware':
      return config.blockMalware;
    case 'cryptominer':
      return config.blockCryptominers;
    case 'scam':
      return config.blockScams;
  }
}

function isOfficialBrandHost(host: string): boolean {
  for (const domains of Object.values(OFFICIAL_BRAND_DOMAINS)) {
    if (domains.some((d) => isDomainOrSubdomain(host, d))) {
      return true;
    }
  }
  return false;
}

function isDevOrReferenceHost(host: string): boolean {
  return DEV_AND_REFERENCE_HOSTS.some((d) => isDomainOrSubdomain(host, d));
}

function containsBrandStem(text: string): boolean {
  const lower = text.toLowerCase();
  return BRAND_STEMS.some((stem) => lower.includes(stem));
}

/**
 * Analyzes an `http(s)` URL against the local curated threat catalog and
 * privacy-preserving URL heuristics. Returns `null` for non-web schemes,
 * private/loopback hosts, disabled categories, or benign URLs.
 */
export function analyzeUrlThreat(
  urlStr: string,
  config: ThreatProtectionFilterConfig = DEFAULT_FILTER_CONFIG,
): ThreatMatchResult | null {
  if (!config.enabled) return null;

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = normalizeBareHost(parsed.hostname);
  if (!host || isPrivateOrLoopbackHost(host)) {
    return null;
  }

  const sanitizedUrl = sanitizeThreatUrl(urlStr);

  // 0. Path-specific threat URL rules (e.g. SmartScreen/Safe Browsing test pages)
  const urlRuleHit = lookupThreatUrlRule(urlStr);
  if (urlRuleHit && isCategoryEnabled(urlRuleHit.category, config)) {
    return {
      domain: urlRuleHit.domain,
      category: urlRuleHit.category,
      severity: urlRuleHit.severity,
      rule: 'catalog_url',
      label: urlRuleHit.label,
      sanitizedUrl,
    };
  }

  // 1. Curated catalog domain match
  const catalogHit = lookupThreatDomain(host);
  if (catalogHit && isCategoryEnabled(catalogHit.category, config)) {
    return {
      domain: catalogHit.domain,
      category: catalogHit.category,
      severity: catalogHit.severity,
      rule: 'catalog_domain',
      label: catalogHit.label,
      sanitizedUrl,
    };
  }

  if (!config.enableHeuristics) {
    return null;
  }

  const decodedPath = (() => {
    try {
      return decodeURIComponent(parsed.pathname);
    } catch {
      return parsed.pathname;
    }
  })();
  const hostAndPath = `${host}${decodedPath}`.toLowerCase();

  // 2. Userinfo `@` credential spoofing (e.g. https://paypal.com@evil.example/)
  if (config.blockPhishing && parsed.username) {
    const userinfo = (() => {
      try {
        return decodeURIComponent(parsed.username).toLowerCase();
      } catch {
        return parsed.username.toLowerCase();
      }
    })();
    if (userinfo.includes('.') || containsBrandStem(userinfo)) {
      return {
        domain: host,
        category: 'phishing',
        severity: 'high',
        rule: 'userinfo_spoof',
        label: 'URL credential spoofing pattern (@ in host)',
        sanitizedUrl,
      };
    }
  }

  // 3. Punycode IDN homograph with brand stem or auth lure token
  if (
    config.blockPhishing &&
    host.split('.').some((label) => label.startsWith('xn--')) &&
    (containsBrandStem(hostAndPath) || AUTH_LURE_TOKENS.test(hostAndPath))
  ) {
    return {
      domain: host,
      category: 'phishing',
      severity: 'high',
      rule: 'punycode_homograph',
      label: 'Suspicious punycode homograph domain',
      sanitizedUrl,
    };
  }

  // 4. Brand impersonation & typosquatting (skipping official & dev/docs hosts)
  if (
    config.blockPhishing &&
    !isOfficialBrandHost(host) &&
    !isDevOrReferenceHost(host)
  ) {
    for (const entry of TYPOSQUAT_PATTERNS) {
      if (entry.pattern.test(host)) {
        return {
          domain: host,
          category: 'phishing',
          severity: 'high',
          rule: 'brand_impersonation',
          label: `Lookalike domain impersonating ${entry.brand}`,
          sanitizedUrl,
        };
      }
    }

    const hostLabels = host.split('.');
    const hasAuthLure = AUTH_LURE_TOKENS.test(hostAndPath);
    if (hasAuthLure) {
      for (const [brand, officialDomains] of Object.entries(
        OFFICIAL_BRAND_DOMAINS,
      )) {
        const matchesBrand = hostLabels.some((lbl) => lbl.includes(brand));
        const isOfficial = officialDomains.some((d) =>
          isDomainOrSubdomain(host, d),
        );
        if (matchesBrand && !isOfficial) {
          return {
            domain: host,
            category: 'phishing',
            severity: 'high',
            rule: 'brand_impersonation',
            label: `Possible ${brand} phishing page`,
            sanitizedUrl,
          };
        }
      }
    }
  }

  // 5. Public IPv4 literal host + credential/auth path
  if (
    config.blockPhishing &&
    isPublicIpv4Host(host) &&
    AUTH_LURE_TOKENS.test(decodedPath)
  ) {
    return {
      domain: host,
      category: 'phishing',
      severity: 'high',
      rule: 'ip_credential_lure',
      label: 'Direct IP address requesting account credentials',
      sanitizedUrl,
    };
  }

  // 6. High-risk executable download + fake-update / crack / antivirus lure
  if (
    config.blockMalware &&
    HIGH_RISK_EXT_REGEX.test(decodedPath) &&
    DOWNLOAD_LURE_REGEX.test(hostAndPath)
  ) {
    return {
      domain: host,
      category: 'malware',
      severity: 'high',
      rule: 'suspicious_download',
      label: 'Suspicious executable download lure',
      sanitizedUrl,
    };
  }

  // 7. High-confidence tech-support / fake-virus / giveaway scam signatures
  if (config.blockScams && SCAM_SIGNATURE_REGEX.test(hostAndPath)) {
    return {
      domain: host,
      category: 'scam',
      severity: 'medium',
      rule: 'scam_pattern',
      label: 'Suspicious tech-support or giveaway scam pattern',
      sanitizedUrl,
    };
  }

  return null;
}
