import { extractRegistrableHost } from './domainMatcher.ts';
import { analyzeUrlThreat } from './threatCatalog.ts';

export const WEBMAIL_PROVIDERS = [
  'gmail',
  'outlook',
  'yahoo',
  'proton',
  'zoho',
] as const;
export type WebmailProvider = (typeof WEBMAIL_PROVIDERS)[number];

export const WEBMAIL_HOST_PATTERNS = [
  '*://mail.google.com/*',
  '*://outlook.live.com/*',
  '*://outlook.office.com/*',
  '*://outlook.office365.com/*',
  '*://mail.yahoo.com/*',
  '*://mail.proton.me/*',
  '*://mail.protonmail.com/*',
  '*://mail.zoho.com/*',
  '*://mail.zoho.in/*',
] as const;

export type EmailRiskLevel = 'high' | 'medium';

export interface EmailLinkSample {
  href: string;
  visibleText: string;
}

export interface EmailAnalysisInput {
  provider: WebmailProvider;
  senderName: string;
  senderEmail: string;
  replyToEmail?: string;
  subject: string;
  bodyText: string;
  links: EmailLinkSample[];
  attachments: string[];
}

export interface EmailMonitorFilterConfig {
  enabled: boolean;
  showInlineBanner: boolean;
  scanLinks: boolean;
  scanAttachments: boolean;
  detectSpoofing: boolean;
  trustedSenderDomains: readonly string[];
}

export type EmailSignalId =
  | 'malicious_link'
  | 'link_text_mismatch'
  | 'brand_sender_spoof'
  | 'punycode_sender'
  | 'reply_to_mismatch'
  | 'dangerous_attachment'
  | 'urgency_credential_lure'
  | 'financial_scam_lure'
  | 'url_shortener_lure';

export interface EmailSignal {
  id: EmailSignalId;
  severity: 'high' | 'medium' | 'low';
  score: number;
  label: string;
}

export interface EmailAnalysisResult {
  flagged: boolean;
  riskLevel: 'high' | 'medium' | 'low';
  score: number;
  provider: WebmailProvider;
  senderDomain: string;
  senderMasked: string;
  subjectPreview: string;
  fingerprint: string;
  signals: EmailSignal[];
  suspiciousLinkCount: number;
  dangerousAttachmentCount: number;
}

const HOST_TO_PROVIDER: ReadonlyArray<{
  host: string;
  provider: WebmailProvider;
}> = [
  { host: 'mail.google.com', provider: 'gmail' },
  { host: 'outlook.live.com', provider: 'outlook' },
  { host: 'outlook.office.com', provider: 'outlook' },
  { host: 'outlook.office365.com', provider: 'outlook' },
  { host: 'mail.yahoo.com', provider: 'yahoo' },
  { host: 'mail.proton.me', provider: 'proton' },
  { host: 'mail.protonmail.com', provider: 'proton' },
  { host: 'mail.zoho.com', provider: 'zoho' },
  { host: 'mail.zoho.in', provider: 'zoho' },
];

export function resolveWebmailProvider(
  hostname: string,
): WebmailProvider | null {
  const bare = hostname.trim().toLowerCase().replace(/\.+$/, '');
  for (const entry of HOST_TO_PROVIDER) {
    if (bare === entry.host) {
      return entry.provider;
    }
  }
  return null;
}

const CONSUMER_EMAIL_DOMAINS = new Set<string>([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'mail.com',
  'zoho.com',
  'gmx.com',
  'yandex.com',
]);

const PROTECTED_BRANDS: ReadonlyArray<{
  name: string;
  match: RegExp;
  officialDomains: readonly string[];
}> = [
  { name: 'PayPal', match: /\bpaypal\b/i, officialDomains: ['paypal.com'] },
  {
    name: 'Apple',
    match: /\b(apple id|apple support|icloud)\b/i,
    officialDomains: ['apple.com', 'icloud.com'],
  },
  {
    name: 'Microsoft',
    match: /\b(microsoft|office 365|outlook security|onedrive)\b/i,
    officialDomains: [
      'microsoft.com',
      'microsoftonline.com',
      'office.com',
      'live.com',
      'outlook.com',
    ],
  },
  {
    name: 'Google',
    match: /\b(google account|google workspace|google security)\b/i,
    officialDomains: ['google.com', 'youtube.com', 'accounts.google.com'],
  },
  { name: 'Amazon', match: /\bamazon\b/i, officialDomains: ['amazon.com'] },
  { name: 'Netflix', match: /\bnetflix\b/i, officialDomains: ['netflix.com'] },
  {
    name: 'Chase',
    match: /\bchase\s+(bank|card|credit|fraud|security|support|alerts?)\b/i,
    officialDomains: ['chase.com'],
  },
  {
    name: 'Wells Fargo',
    match: /\bwells fargo\b/i,
    officialDomains: ['wellsfargo.com'],
  },
  {
    name: 'Bank of America',
    match: /\bbank of america\b/i,
    officialDomains: ['bankofamerica.com'],
  },
  { name: 'Coinbase', match: /\bcoinbase\b/i, officialDomains: ['coinbase.com'] },
  { name: 'Binance', match: /\bbinance\b/i, officialDomains: ['binance.com', 'binance.us'] },
  { name: 'MetaMask', match: /\bmetamask\b/i, officialDomains: ['metamask.io'] },
  { name: 'DHL', match: /\bdhl\b/i, officialDomains: ['dhl.com'] },
  { name: 'FedEx', match: /\bfedex\b/i, officialDomains: ['fedex.com'] },
  { name: 'USPS', match: /\busps\b/i, officialDomains: ['usps.com'] },
  { name: 'DocuSign', match: /\bdocusign\b/i, officialDomains: ['docusign.com', 'docusign.net'] },
  { name: 'Dropbox', match: /\bdropbox\b/i, officialDomains: ['dropbox.com'] },
  { name: 'Instagram', match: /\binstagram\b/i, officialDomains: ['instagram.com'] },
  {
    name: 'Facebook',
    match: /\b(facebook|meta security)\b/i,
    officialDomains: ['facebook.com', 'meta.com', 'fb.com'],
  },
  {
    name: 'Steam',
    match: /\bsteam\s+(support|security|guard|community|account|store)\b/i,
    officialDomains: ['steampowered.com', 'steamcommunity.com'],
  },
  { name: 'Discord', match: /\bdiscord\b/i, officialDomains: ['discord.com'] },
];

const DANGEROUS_EXTENSIONS = new Set<string>([
  '.exe',
  '.scr',
  '.bat',
  '.cmd',
  '.vbs',
  '.js',
  '.jse',
  '.ps1',
  '.msi',
  '.hta',
  '.iso',
  '.img',
  '.lnk',
  '.docm',
  '.xlsm',
  '.pptm',
  '.jar',
]);

const SHORTENER_DOMAINS = new Set<string>([
  'bit.ly',
  'tinyurl.com',
  'rb.gy',
  'cutt.ly',
  'ow.ly',
  'shorturl.at',
  'is.gd',
]);

const URGENCY_RE =
  /\b(urgent|immediately|action required|account suspended|account locked|will be closed|within 24 hours|final notice|unauthorized login|security alert|verify immediately|unusual activity)\b/i;

const CREDENTIAL_ASK_RE =
  /\b(verify your account|confirm your password|reset your password|update payment|billing information|enter your seed phrase|recovery phrase|sign in now|click below to verify|provide your ssn|social security)\b/i;

const FINANCIAL_SCAM_RE =
  /\b(wire transfer|gift card|crypto giveaway|double your btc|lottery winner|you have won|inheritance|advance fee|customs fee|unpaid toll fee|claim your prize|urgent tax refund)\b/i;

const DOMAIN_LIKE_TEXT_RE =
  /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:\/.*)?$/i;

function extractEmailDomain(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx < 0) return '';
  return trimmed
    .slice(atIdx + 1)
    .replace(/[>\s,;]+$/g, '')
    .replace(/\.+$/, '');
}

function isDomainOrSubdomain(host: string, target: string): boolean {
  const cleanHost = host.toLowerCase().replace(/^www\./, '');
  const cleanTarget = target.toLowerCase().replace(/^www\./, '');
  return cleanHost === cleanTarget || cleanHost.endsWith(`.${cleanTarget}`);
}

/**
 * Unwraps Microsoft Safe Links redirect URLs so the true target host can be
 * inspected locally.
 */
export function unwrapSafeLink(rawHref: string): string {
  try {
    const parsed = new URL(rawHref);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('safelinks.protection.outlook.com')) {
      const inner = parsed.searchParams.get('url');
      if (inner && /^https?:\/\//i.test(inner)) {
        return inner;
      }
    }
    if (
      (host === 'google.com' || host === 'www.google.com') &&
      parsed.pathname === '/url'
    ) {
      const inner =
        parsed.searchParams.get('q') ?? parsed.searchParams.get('url');
      if (inner && /^https?:\/\//i.test(inner)) {
        return inner;
      }
    }
  } catch {
    // Return original URL when unparseable.
  }
  return rawHref;
}

/**
 * Masks the local-part of an email address (`alice.smith@example.com` ->
 * `a***@example.com`) so full PII addresses are never persisted in local logs.
 */
export function maskEmailAddress(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1).replace(/[>\s,;]+$/g, '');
  const firstChar = local[0] ?? '*';
  return `${firstChar}***@${domain}`;
}

/**
 * Deterministic lightweight hash key for deduplicating repeated alerts for the
 * same opened email message (never stores body content).
 */
export function computeEmailFingerprint(
  provider: WebmailProvider,
  senderEmail: string,
  subject: string,
): string {
  const input = `${provider}|${senderEmail.trim().toLowerCase()}|${subject
    .trim()
    .toLowerCase()
    .slice(0, 120)}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `em-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function isDangerousAttachmentName(rawName: string): boolean {
  const name = rawName.trim().toLowerCase();
  if (!name) return false;
  for (const ext of DANGEROUS_EXTENSIONS) {
    if (name.endsWith(ext)) return true;
  }
  return /\.(pdf|docx?|xlsx?|jpg|png|txt|zip)\.(exe|scr|bat|cmd|vbs|js|ps1|msi|hta)$/i.test(
    name,
  );
}

/**
 * Analyzes an opened webmail message strictly in memory on the user's device.
 * Never returns or persists the raw email body.
 */
export function analyzeSuspiciousEmail(
  input: EmailAnalysisInput,
  config: EmailMonitorFilterConfig,
): EmailAnalysisResult {
  const senderDomain = extractEmailDomain(input.senderEmail);
  const senderMasked = maskEmailAddress(input.senderEmail);
  const subjectPreview = input.subject.trim().slice(0, 80) || '(No subject)';
  const fingerprint = computeEmailFingerprint(
    input.provider,
    input.senderEmail,
    input.subject,
  );

  if (!config.enabled) {
    return {
      flagged: false,
      riskLevel: 'low',
      score: 0,
      provider: input.provider,
      senderDomain,
      senderMasked,
      subjectPreview,
      fingerprint,
      signals: [],
      suspiciousLinkCount: 0,
      dangerousAttachmentCount: 0,
    };
  }

  if (
    senderDomain &&
    config.trustedSenderDomains.some((d) =>
      isDomainOrSubdomain(senderDomain, d),
    )
  ) {
    return {
      flagged: false,
      riskLevel: 'low',
      score: 0,
      provider: input.provider,
      senderDomain,
      senderMasked,
      subjectPreview,
      fingerprint,
      signals: [],
      suspiciousLinkCount: 0,
      dangerousAttachmentCount: 0,
    };
  }

  const signals: EmailSignal[] = [];
  const addSignal = (signal: EmailSignal) => {
    if (!signals.some((s) => s.id === signal.id)) {
      signals.push(signal);
    }
  };

  let suspiciousLinkCount = 0;
  let dangerousAttachmentCount = 0;
  const combinedText = `${input.subject} ${input.bodyText.slice(0, 4000)}`;
  const hasUrgency = URGENCY_RE.test(combinedText);
  const hasCredentialAsk = CREDENTIAL_ASK_RE.test(combinedText);

  // 1. Links (malicious threat catalog/heuristics, text mismatch, shorteners)
  if (config.scanLinks) {
    let foundShortener = false;
    for (const link of input.links.slice(0, 40)) {
      const unwrapped = unwrapSafeLink(link.href);
      if (!/^https?:\/\//i.test(unwrapped)) continue;

      const threatHit = analyzeUrlThreat(unwrapped);
      if (threatHit) {
        suspiciousLinkCount += 1;
        addSignal({
          id: 'malicious_link',
          severity: 'high',
          score: 60,
          label: `Malicious link detected (${threatHit.category}: ${threatHit.domain})`,
        });
      }

      const visible = link.visibleText.trim();
      const visibleMatch = DOMAIN_LIKE_TEXT_RE.exec(visible);
      if (visibleMatch && visibleMatch[1]) {
        const visibleHost = visibleMatch[1].toLowerCase().replace(/^www\./, '');
        const actualHost = extractRegistrableHost(unwrapped);
        if (
          actualHost &&
          visibleHost !== actualHost &&
          !actualHost.endsWith(`.${visibleHost}`) &&
          !visibleHost.endsWith(`.${actualHost}`)
        ) {
          suspiciousLinkCount += 1;
          addSignal({
            id: 'link_text_mismatch',
            severity: 'high',
            score: 40,
            label: `Deceptive link text (${visibleHost} → ${actualHost})`,
          });
        }
      }

      const linkHost = extractRegistrableHost(unwrapped);
      if (linkHost && SHORTENER_DOMAINS.has(linkHost)) {
        foundShortener = true;
      }
    }

    if (foundShortener && (hasUrgency || hasCredentialAsk)) {
      addSignal({
        id: 'url_shortener_lure',
        severity: 'low',
        score: 15,
        label: 'Shortened link paired with urgent or credential request',
      });
    }
  }

  // 2. Spoofing checks (brand impersonation, punycode sender, reply-to mismatch)
  if (config.detectSpoofing && senderDomain) {
    if (senderDomain.split('.').some((label) => label.startsWith('xn--'))) {
      addSignal({
        id: 'punycode_sender',
        severity: 'high',
        score: 40,
        label: `Suspicious punycode sender domain (${senderDomain})`,
      });
    }

    for (const brand of PROTECTED_BRANDS) {
      const inSenderName = brand.match.test(input.senderName);
      const inSubject = brand.match.test(input.subject);
      if (!inSenderName && !inSubject) continue;
      const isOfficial = brand.officialDomains.some((d) =>
        isDomainOrSubdomain(senderDomain, d),
      );
      if (!isOfficial) {
        if (inSenderName || (inSubject && (hasUrgency || hasCredentialAsk))) {
          addSignal({
            id: 'brand_sender_spoof',
            severity: 'high',
            score: 45,
            label: `Possible ${brand.name} impersonation from ${senderDomain}`,
          });
          break;
        }
      }
    }

    if (input.replyToEmail) {
      const replyDomain = extractEmailDomain(input.replyToEmail);
      if (
        replyDomain &&
        replyDomain !== senderDomain &&
        !isDomainOrSubdomain(replyDomain, senderDomain) &&
        !isDomainOrSubdomain(senderDomain, replyDomain) &&
        (CONSUMER_EMAIL_DOMAINS.has(replyDomain) ||
          hasUrgency ||
          hasCredentialAsk)
      ) {
        addSignal({
          id: 'reply_to_mismatch',
          severity: 'medium',
          score: 25,
          label: `Reply-To domain (${replyDomain}) differs from sender (${senderDomain})`,
        });
      }
    }
  }

  // 3. Dangerous attachment extensions & double extensions
  if (config.scanAttachments) {
    for (const filename of input.attachments.slice(0, 20)) {
      if (isDangerousAttachmentName(filename)) {
        dangerousAttachmentCount += 1;
        addSignal({
          id: 'dangerous_attachment',
          severity: 'high',
          score: 45,
          label: `Risky attachment file type (${filename.trim().slice(0, 48)})`,
        });
      }
    }
  }

  // 4. Urgency + credential ask or financial scam phrasing
  if (hasUrgency && hasCredentialAsk) {
    addSignal({
      id: 'urgency_credential_lure',
      severity: 'medium',
      score: 25,
      label: 'Urgent language paired with account or password request',
    });
  }

  if (FINANCIAL_SCAM_RE.test(combinedText)) {
    addSignal({
      id: 'financial_scam_lure',
      severity: 'medium',
      score: 30,
      label: 'Financial, prize, or advance-fee scam phrasing',
    });
  }

  const score = signals.reduce((sum, s) => sum + s.score, 0);
  const riskLevel: 'high' | 'medium' | 'low' =
    score >= 55 ? 'high' : score >= 30 ? 'medium' : 'low';

  return {
    flagged: score >= 30,
    riskLevel,
    score,
    provider: input.provider,
    senderDomain,
    senderMasked,
    subjectPreview,
    fingerprint,
    signals,
    suspiciousLinkCount,
    dangerousAttachmentCount,
  };
}
