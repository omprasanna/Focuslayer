import { sha256Hex } from './crypto.ts';
import { extractRegistrableHost } from './domainMatcher.ts';

export const PII_LEAK_TYPES = [
  'credit_card',
  'ssn',
  'api_key',
  'private_key',
  'insecure_password',
  'url_pii',
  'monitored_identity',
] as const;
export type PiiLeakType = (typeof PII_LEAK_TYPES)[number];

export const PII_LEAK_SOURCES = [
  'url',
  'form_input',
  'clipboard_paste',
] as const;
export type PiiLeakSource = (typeof PII_LEAK_SOURCES)[number];

export type PiiSeverity = 'high' | 'medium';

export interface PiiDetection {
  type: PiiLeakType;
  severity: PiiSeverity;
  label: string;
  redactedPreview: string;
}

export interface MonitoredIdentityRef {
  id: string;
  kind: 'email' | 'phone';
  maskedLabel: string;
  valueHash: string;
  createdAt: string;
}

export interface KnownDataBreach {
  domain: string;
  name: string;
  year: number;
  exposedData: readonly string[];
  severity: PiiSeverity;
  summary: string;
}

export interface BreachAuditMatch extends KnownDataBreach {
  matchedDomain: string;
  source: 'visited' | 'monitored_email';
}

export interface PasswordHygieneResult {
  score: 0 | 1 | 2 | 3 | 4;
  verdict: 'Very weak' | 'Weak' | 'Fair' | 'Strong' | 'Very strong';
  isCommon: boolean;
  warnings: string[];
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const bare = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!bare) return true;
  if (
    bare === 'localhost' ||
    bare.endsWith('.localhost') ||
    bare === '127.0.0.1' ||
    bare === '::1' ||
    bare === '0.0.0.0' ||
    bare.endsWith('.local')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
  }
  return false;
}

/**
 * Matches major payment-card IIN/BIN prefixes (Visa, Mastercard, Amex,
 * Discover, JCB, Diners Club, UnionPay, Maestro) to avoid false positives on
 * Unix millisecond timestamps, ISBN-13s, and order IDs that pass Luhn.
 */
function isKnownCardIin(digits: string): boolean {
  return (
    /^4\d{12}(?:\d{3}|\d{6})?$/.test(digits) ||
    /^(?:5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12})$/.test(
      digits,
    ) ||
    /^3[47]\d{13}$/.test(digits) ||
    /^6(?:011\d{12}|5\d{14}|4[4-9]\d{13})$/.test(digits) ||
    /^35(?:2[89]|[3-8]\d)\d{12,15}$/.test(digits) ||
    /^3(?:0[0-5]|[68]\d)\d{11,14}$/.test(digits) ||
    /^62\d{14,17}$/.test(digits) ||
    /^(?:50|5[6-9]|6[0-9])\d{10,17}$/.test(digits)
  );
}

/**
 * Validates a payment card digit string using the Luhn mod-10 checksum.
 */
export function isValidLuhn(rawDigits: string): boolean {
  const digits = rawDigits.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (Number.isNaN(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function normalizeIdentityValue(
  kind: 'email' | 'phone',
  raw: string,
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (kind === 'email') {
    const lowered = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lowered)) return null;
    return lowered;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return digits;
}

export function maskIdentityValue(kind: 'email' | 'phone', raw: string): string {
  if (kind === 'email') {
    const normalized = raw.trim().toLowerCase();
    const atIndex = normalized.indexOf('@');
    if (atIndex <= 0) return '***@***';
    const local = normalized.slice(0, atIndex);
    const domain = normalized.slice(atIndex + 1);
    const prefix = local[0] ?? '*';
    return `${prefix}***@${domain}`;
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 4) return '***-***-****';
  return `***-***-${digits.slice(-4)}`;
}

const CREDIT_CARD_CANDIDATE_RE =
  /(?:^|[^\d])((?:\d[ -]?){12,18}\d)(?!\d)/g;

const SSN_CANDIDATE_RE = /\b(\d{3})-(\d{2})-(\d{4})\b/g;

const API_KEY_PATTERNS: ReadonlyArray<{
  label: string;
  regex: RegExp;
  prefixLen: number;
}> = [
  {
    label: 'AWS access key exposed',
    regex: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g,
    prefixLen: 4,
  },
  {
    label: 'GitHub access token exposed',
    regex: /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})\b/g,
    prefixLen: 4,
  },
  {
    label: 'Secret API key exposed',
    regex: /\b(sk-(?:live-|test-|proj-)?[A-Za-z0-9_-]{20,})\b/g,
    prefixLen: 3,
  },
  {
    label: 'Google API key exposed',
    regex: /\b(AIza[0-9A-Za-z_-]{35})\b/g,
    prefixLen: 4,
  },
  {
    label: 'Slack token exposed',
    regex: /\b(xox[baprs]-[0-9A-Za-z-]{20,})\b/g,
    prefixLen: 5,
  },
];

const PRIVATE_KEY_RE =
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/;

function maskSecretToken(token: string, prefixLen: number): string {
  const prefix = token.slice(0, prefixLen);
  const suffix = token.slice(-4);
  return `${prefix}****${suffix}`;
}

function isValidUsSsn(area: string, group: string, serial: string): boolean {
  const areaNum = Number(area);
  if (areaNum === 0 || areaNum === 666 || areaNum >= 900) return false;
  if (group === '00' || serial === '0000') return false;
  return true;
}

/**
 * Scans arbitrary text in memory and returns only redacted detections (zero raw
 * PII or secret values are ever included in the returned objects).
 */
export function detectPiiInText(text: string): PiiDetection[] {
  if (!text || text.length < 8) return [];
  const sample = text.slice(0, 20_000);
  const detections: PiiDetection[] = [];
  const seenTypes = new Set<string>();

  const pushUnique = (det: PiiDetection): void => {
    const key = `${det.type}:${det.redactedPreview}`;
    if (seenTypes.has(key)) return;
    seenTypes.add(key);
    detections.push(det);
  };

  if (PRIVATE_KEY_RE.test(sample)) {
    pushUnique({
      type: 'private_key',
      severity: 'high',
      label: 'Private cryptographic key detected',
      redactedPreview: '-----BEGIN *** PRIVATE KEY-----',
    });
  }

  for (const pattern of API_KEY_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const match = pattern.regex.exec(sample);
    if (match?.[1]) {
      pushUnique({
        type: 'api_key',
        severity: 'high',
        label: pattern.label,
        redactedPreview: maskSecretToken(match[1], pattern.prefixLen),
      });
    }
  }

  SSN_CANDIDATE_RE.lastIndex = 0;
  let ssnMatch: RegExpExecArray | null = SSN_CANDIDATE_RE.exec(sample);
  while (ssnMatch !== null) {
    const area = ssnMatch[1];
    const group = ssnMatch[2];
    const serial = ssnMatch[3];
    if (area && group && serial && isValidUsSsn(area, group, serial)) {
      pushUnique({
        type: 'ssn',
        severity: 'high',
        label: 'US Social Security Number pattern detected',
        redactedPreview: `***-**-${serial}`,
      });
      break;
    }
    ssnMatch = SSN_CANDIDATE_RE.exec(sample);
  }

  CREDIT_CARD_CANDIDATE_RE.lastIndex = 0;
  let cardMatch: RegExpExecArray | null = CREDIT_CARD_CANDIDATE_RE.exec(sample);
  while (cardMatch !== null) {
    const raw = cardMatch[1];
    if (raw) {
      const digits = raw.replace(/\D/g, '');
      if (isKnownCardIin(digits) && isValidLuhn(digits)) {
        pushUnique({
          type: 'credit_card',
          severity: 'high',
          label: 'Payment card number detected (Luhn verified)',
          redactedPreview: `****-****-****-${digits.slice(-4)}`,
        });
        break;
      }
    }
    cardMatch = CREDIT_CARD_CANDIDATE_RE.exec(sample);
  }

  return detections;
}

const SENSITIVE_URL_PARAMS = new Set<string>([
  'password',
  'passwd',
  'pwd',
  'passcode',
  'ssn',
  'social_security',
  'card_number',
  'cardnumber',
  'cc',
  'creditcard',
  'cvv',
  'cvc',
  'api_key',
  'apikey',
  'secret',
  'client_secret',
  'auth_token',
  'access_token',
  'private_key',
]);

const EMAIL_URL_PARAMS = new Set<string>([
  'email',
  'user_email',
  'mail',
  'e-mail',
]);

/**
 * Inspects an `http(s)` URL's query string and hash parameters for exposed
 * credentials, tokens, emails, or Luhn/SSN/API-key values. Never returns raw
 * parameter values.
 */
export function detectPiiInUrl(urlStr: string): PiiDetection[] {
  if (!/^https?:\/\//i.test(urlStr)) return [];
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return [];
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) return [];

  const detections: PiiDetection[] = [];
  const seenKeys = new Set<string>();
  const paramPairs: Array<[string, string]> = [];

  for (const [k, v] of parsed.searchParams.entries()) {
    paramPairs.push([k, v]);
  }
  if (parsed.hash && parsed.hash.includes('=')) {
    const hashQuery = parsed.hash.replace(/^#\/?/, '').split('?').pop() ?? '';
    if (hashQuery.includes('=')) {
      const hashParams = new URLSearchParams(hashQuery);
      for (const [k, v] of hashParams.entries()) {
        paramPairs.push([k, v]);
      }
    }
  }

  for (const [rawKey, rawValue] of paramPairs) {
    if (!rawValue) continue;
    const key = rawKey.trim().toLowerCase();

    if (SENSITIVE_URL_PARAMS.has(key)) {
      const dedupeKey = `url_pii:${key}`;
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.add(dedupeKey);
        detections.push({
          type: 'url_pii',
          severity: 'high',
          label: `Sensitive parameter "${key}" exposed in URL`,
          redactedPreview: `${key}=***`,
        });
      }
      continue;
    }

    if (
      EMAIL_URL_PARAMS.has(key) &&
      /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawValue.trim())
    ) {
      const dedupeKey = `url_pii:${key}:email`;
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.add(dedupeKey);
        detections.push({
          type: 'url_pii',
          severity: 'medium',
          label: `Email address exposed in URL parameter "${key}"`,
          redactedPreview: `${key}=${maskIdentityValue('email', rawValue)}`,
        });
      }
      continue;
    }

    const inner = detectPiiInText(rawValue);
    for (const det of inner) {
      const dedupeKey = `${det.type}:${det.redactedPreview}`;
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.add(dedupeKey);
        detections.push(det);
      }
    }
  }

  return detections;
}

const EMAIL_TOKEN_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_TOKEN_RE = /(?:\+?\d[\d\s().-]{6,}\d)/g;

/**
 * Hashes extracted email and phone tokens in memory via SHA-256 and compares
 * against the user's locally stored monitored identity hashes.
 */
export async function matchMonitoredIdentitiesInText(
  text: string,
  identities: readonly MonitoredIdentityRef[],
): Promise<PiiDetection[]> {
  if (!text || identities.length === 0) return [];
  const sample = text.slice(0, 20_000);

  const emailHashes = new Map<string, MonitoredIdentityRef>();
  const phoneHashes = new Map<string, MonitoredIdentityRef>();
  for (const id of identities) {
    if (id.kind === 'email') {
      emailHashes.set(id.valueHash.toLowerCase(), id);
    } else if (id.kind === 'phone') {
      phoneHashes.set(id.valueHash.toLowerCase(), id);
    }
  }

  const detections: PiiDetection[] = [];
  const matchedIds = new Set<string>();

  if (emailHashes.size > 0) {
    const emailCandidates = new Set<string>();
    const rawMatches = sample.match(EMAIL_TOKEN_RE) ?? [];
    for (const raw of rawMatches) {
      const normalized = normalizeIdentityValue('email', raw);
      if (normalized) emailCandidates.add(normalized);
      if (emailCandidates.size >= 30) break;
    }
    for (const candidate of emailCandidates) {
      const hash = await sha256Hex(candidate);
      const hit = emailHashes.get(hash);
      if (hit && !matchedIds.has(hit.id)) {
        matchedIds.add(hit.id);
        detections.push({
          type: 'monitored_identity',
          severity: 'medium',
          label: 'Monitored email address entered on page',
          redactedPreview: hit.maskedLabel,
        });
      }
    }
  }

  if (phoneHashes.size > 0) {
    const phoneCandidates = new Set<string>();
    const rawMatches = sample.match(PHONE_TOKEN_RE) ?? [];
    for (const raw of rawMatches) {
      const normalized = normalizeIdentityValue('phone', raw);
      if (normalized) phoneCandidates.add(normalized);
      if (phoneCandidates.size >= 30) break;
    }
    for (const candidate of phoneCandidates) {
      const hash = await sha256Hex(candidate);
      const hit = phoneHashes.get(hash);
      if (hit && !matchedIds.has(hit.id)) {
        matchedIds.add(hit.id);
        detections.push({
          type: 'monitored_identity',
          severity: 'medium',
          label: 'Monitored phone number entered on page',
          redactedPreview: hit.maskedLabel,
        });
      }
    }
  }

  return detections;
}

/**
 * Curated offline catalog of major historical data breaches used purely for
 * local cross-referencing against visited domains and monitored email domains.
 */
export const KNOWN_DATA_BREACHES: readonly KnownDataBreach[] = [
  { domain: 'linkedin.com', name: 'LinkedIn', year: 2021, exposedData: ['Emails', 'Names', 'Job titles'], severity: 'medium', summary: '700M scraped records distributed online.' },
  { domain: 'adobe.com', name: 'Adobe', year: 2013, exposedData: ['Emails', 'Encrypted passwords', 'Hints'], severity: 'high', summary: '153M accounts exposed in historic breach.' },
  { domain: 'dropbox.com', name: 'Dropbox', year: 2012, exposedData: ['Emails', 'Hashed passwords'], severity: 'high', summary: '68M user credentials leaked.' },
  { domain: 'canva.com', name: 'Canva', year: 2019, exposedData: ['Emails', 'Usernames', 'Locations'], severity: 'medium', summary: '137M customer records exposed.' },
  { domain: 'yahoo.com', name: 'Yahoo', year: 2013, exposedData: ['Emails', 'Passwords', 'Security questions'], severity: 'high', summary: '3B accounts affected by historic breach.' },
  { domain: 'twitter.com', name: 'Twitter / X', year: 2023, exposedData: ['Emails', 'Handles'], severity: 'medium', summary: '200M email-to-handle records leaked.' },
  { domain: 'x.com', name: 'X (Twitter)', year: 2023, exposedData: ['Emails', 'Handles'], severity: 'medium', summary: 'Historic Twitter email exposure applies to X accounts.' },
  { domain: 'facebook.com', name: 'Facebook', year: 2021, exposedData: ['Phone numbers', 'Emails', 'Names'], severity: 'high', summary: '533M user phone numbers and profiles exposed.' },
  { domain: 'lastpass.com', name: 'LastPass', year: 2022, exposedData: ['Password vaults', 'Emails'], severity: 'high', summary: 'Encrypted customer password vaults exfiltrated.' },
  { domain: 'trello.com', name: 'Trello', year: 2024, exposedData: ['Emails', 'Usernames'], severity: 'medium', summary: '15M email addresses exposed via API scraping.' },
  { domain: 'duolingo.com', name: 'Duolingo', year: 2023, exposedData: ['Emails', 'Names', 'Learning data'], severity: 'medium', summary: '2.6M profiles scraped and leaked.' },
  { domain: 'myfitnesspal.com', name: 'MyFitnessPal', year: 2018, exposedData: ['Emails', 'Hashed passwords'], severity: 'high', summary: '144M accounts compromised.' },
  { domain: 'zynga.com', name: 'Zynga', year: 2019, exposedData: ['Emails', 'Passwords', 'Phone numbers'], severity: 'high', summary: '172M gaming accounts exposed.' },
  { domain: 'dubsmash.com', name: 'Dubsmash', year: 2018, exposedData: ['Emails', 'Passwords'], severity: 'high', summary: '162M accounts breached.' },
  { domain: 'imgur.com', name: 'Imgur', year: 2014, exposedData: ['Emails', 'Hashed passwords'], severity: 'medium', summary: '1.7M accounts leaked in 2017 disclosure.' },
  { domain: 'wattpad.com', name: 'Wattpad', year: 2020, exposedData: ['Emails', 'Passwords', 'Names'], severity: 'high', summary: '270M records breached and traded.' },
  { domain: 'deezer.com', name: 'Deezer', year: 2019, exposedData: ['Emails', 'Names', 'Birthdates'], severity: 'medium', summary: '229M user records exposed via third party.' },
  { domain: 'dailymotion.com', name: 'Dailymotion', year: 2016, exposedData: ['Emails', 'Hashed passwords'], severity: 'medium', summary: '85M accounts exposed.' },
  { domain: 'tumblr.com', name: 'Tumblr', year: 2013, exposedData: ['Emails', 'Hashed passwords'], severity: 'medium', summary: '65M accounts exposed.' },
  { domain: 'marriott.com', name: 'Marriott', year: 2018, exposedData: ['Emails', 'Names', 'Passport numbers'], severity: 'high', summary: '500M Starwood guest records breached.' },
  { domain: 'equifax.com', name: 'Equifax', year: 2017, exposedData: ['SSNs', 'Birthdates', 'Addresses'], severity: 'high', summary: '147M consumer credit records exposed.' },
  { domain: 'ticketmaster.com', name: 'Ticketmaster', year: 2024, exposedData: ['Names', 'Emails', 'Partial cards'], severity: 'high', summary: '560M customer records claimed in breach.' },
  { domain: 'att.com', name: 'AT&T', year: 2024, exposedData: ['SSNs', 'Phone numbers', 'Call metadata'], severity: 'high', summary: '73M customer records and call logs exposed.' },
  { domain: 't-mobile.com', name: 'T-Mobile', year: 2021, exposedData: ['SSNs', 'Phone numbers', 'Names'], severity: 'high', summary: '54M subscriber records breached.' },
  { domain: '23andme.com', name: '23andMe', year: 2023, exposedData: ['Ancestry data', 'Names'], severity: 'high', summary: '6.9M user profiles accessed via credential stuffing.' },
  { domain: 'chegg.com', name: 'Chegg', year: 2018, exposedData: ['Emails', 'Passwords'], severity: 'high', summary: '40M student accounts compromised.' },
  { domain: 'stockx.com', name: 'StockX', year: 2019, exposedData: ['Emails', 'Passwords', 'Addresses'], severity: 'high', summary: '6.8M marketplace accounts exposed.' },
  { domain: 'patreon.com', name: 'Patreon', year: 2015, exposedData: ['Emails', 'Addresses', 'Hashed passwords'], severity: 'high', summary: '2.3M creator and patron records leaked.' },
  { domain: 'bitly.com', name: 'Bitly', year: 2014, exposedData: ['Emails', 'Passwords', 'API keys'], severity: 'medium', summary: 'Historic credential compromise.' },
  { domain: 'ebay.com', name: 'eBay', year: 2014, exposedData: ['Emails', 'Passwords', 'Addresses'], severity: 'high', summary: '145M buyer and seller accounts breached.' },
];

export function lookupKnownBreachForDomain(
  domain: string,
): KnownDataBreach | null {
  const host = extractRegistrableHost(domain) ?? domain.trim().toLowerCase();
  if (!host) return null;
  for (const breach of KNOWN_DATA_BREACHES) {
    if (host === breach.domain || host.endsWith(`.${breach.domain}`)) {
      return breach;
    }
  }
  return null;
}

export function auditBreachedDomains(
  visitedDomains: readonly string[],
  monitoredEmailDomains: readonly string[] = [],
): BreachAuditMatch[] {
  const matches: BreachAuditMatch[] = [];
  const seen = new Set<string>();

  for (const domain of monitoredEmailDomains) {
    const breach = lookupKnownBreachForDomain(domain);
    if (!breach || seen.has(breach.domain)) continue;
    seen.add(breach.domain);
    matches.push({
      ...breach,
      matchedDomain: domain.trim().toLowerCase(),
      source: 'monitored_email',
    });
  }

  for (const domain of visitedDomains) {
    const breach = lookupKnownBreachForDomain(domain);
    if (!breach || seen.has(breach.domain)) continue;
    seen.add(breach.domain);
    matches.push({
      ...breach,
      matchedDomain: domain.trim().toLowerCase(),
      source: 'visited',
    });
  }

  return matches.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    return b.year - a.year;
  });
}

/**
 * Computes a deterministic short FNV-1a hex fingerprint for deduplication
 * without persisting any raw PII value.
 */
export function computePiiLeakFingerprint(
  domain: string,
  leakType: PiiLeakType,
  source: PiiLeakSource,
  detail?: string,
): string {
  const suffix = detail ? `|${detail.trim().toLowerCase()}` : '';
  const input = `${domain.trim().toLowerCase()}|${leakType}|${source}${suffix}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `pii_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

const COMMON_WEAK_PASSWORDS = new Set<string>([
  '123456',
  'password',
  '12345678',
  'qwerty',
  '123456789',
  '12345',
  '1234',
  '111111',
  '1234567',
  'dragon',
  '123123',
  'baseball',
  'abc123',
  'football',
  'monkey',
  'letmein',
  'shadow',
  'master',
  '666666',
  'qwertyuiop',
  '123321',
  'mustang',
  '1234567890',
  'michael',
  '654321',
  'superman',
  '1qaz2wsx',
  '7777777',
  '121212',
  '000000',
  'qazwsx',
  '123qwe',
  'killer',
  'trustno1',
  'jordan',
  'jennifer',
  'zxcvbnm',
  'asdfgh',
  'hunter',
  'buster',
  'soccer',
  'harley',
  'batman',
  'andrew',
  'tigger',
  'sunshine',
  'iloveyou',
  '2000',
  'charlie',
  'robert',
  'thomas',
  'hockey',
  'ranger',
  'daniel',
  'starwars',
  'klaster',
  '112233',
  'george',
  'computer',
  'michelle',
  'jessica',
  'pepper',
  '1111',
  'zxcvbn',
  '555555',
  '11111111',
  '131313',
  'freedom',
  '777777',
  'pass',
  'maggie',
  '159753',
  'aaaaaa',
  'ginger',
  'princess',
  'joshua',
  'cheese',
  'amanda',
  'summer',
  'love',
  'ashley',
  'nicole',
  'chelsea',
  'biteme',
  'matthew',
  'access',
  'yankees',
  '987654321',
  'dallas',
  'austin',
  'thunder',
  'taylor',
  'matrix',
  'welcome',
  'admin',
  'password1',
  'password123',
  'qwerty123',
  'changeme',
  'p@ssw0rd',
]);

/**
 * Purely in-memory local password hygiene check. Never persists or transmits
 * the password anywhere.
 */
export function checkLocalPasswordHygiene(
  password: string,
): PasswordHygieneResult {
  const warnings: string[] = [];
  if (!password) {
    return { score: 0, verdict: 'Very weak', isCommon: false, warnings: ['Enter a password to evaluate locally.'] };
  }

  const lower = password.toLowerCase();
  const isCommon = COMMON_WEAK_PASSWORDS.has(lower);
  if (isCommon) {
    warnings.push('Appears in the top common/breached passwords list.');
  }

  let points = 0;
  if (password.length >= 8) points += 1;
  else warnings.push('Use at least 12 characters (currently under 8).');
  if (password.length >= 12) points += 1;
  else if (password.length >= 8) warnings.push('Consider extending to 12+ characters.');

  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;

  if (classes >= 3) points += 1;
  else warnings.push('Mix uppercase, lowercase, digits, and symbols.');
  if (classes === 4 && password.length >= 14) points += 1;

  if (/(.)\1{2,}/.test(password)) {
    points = Math.max(0, points - 1);
    warnings.push('Avoid repeating the same character 3+ times in a row.');
  }
  if (/^(?:0123|1234|2345|3456|abcd|qwer)/i.test(password)) {
    points = Math.max(0, points - 1);
    warnings.push('Avoid simple keyboard or numeric sequences.');
  }

  if (isCommon) {
    points = 0;
  }

  const score = Math.min(4, Math.max(0, points)) as 0 | 1 | 2 | 3 | 4;
  const verdicts: readonly PasswordHygieneResult['verdict'][] = [
    'Very weak',
    'Weak',
    'Fair',
    'Strong',
    'Very strong',
  ];

  return {
    score,
    verdict: verdicts[score] ?? 'Very weak',
    isCommon,
    warnings,
  };
}
