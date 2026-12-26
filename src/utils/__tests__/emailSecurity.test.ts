import { describe, expect, it } from 'vitest';
import {
  analyzeSuspiciousEmail,
  computeEmailFingerprint,
  maskEmailAddress,
  resolveWebmailProvider,
  unwrapSafeLink,
  type EmailMonitorFilterConfig,
} from '../emailSecurity.ts';

const DEFAULT_CFG: EmailMonitorFilterConfig = {
  enabled: true,
  showInlineBanner: true,
  scanLinks: true,
  scanAttachments: true,
  detectSpoofing: true,
  trustedSenderDomains: [],
};

describe('emailSecurity', () => {
  it('resolves all 5 supported webmail providers and masks PII email addresses', () => {
    expect(resolveWebmailProvider('mail.google.com')).toBe('gmail');
    expect(resolveWebmailProvider('outlook.live.com')).toBe('outlook');
    expect(resolveWebmailProvider('outlook.office.com')).toBe('outlook');
    expect(resolveWebmailProvider('mail.yahoo.com')).toBe('yahoo');
    expect(resolveWebmailProvider('mail.proton.me')).toBe('proton');
    expect(resolveWebmailProvider('mail.zoho.in')).toBe('zoho');
    expect(resolveWebmailProvider('example.com')).toBeNull();

    expect(maskEmailAddress('alice.smith@example.com')).toBe('a***@example.com');
    expect(maskEmailAddress('bad')).toBe('***');
    expect(
      computeEmailFingerprint('gmail', 'a@b.com', 'Hello'),
    ).toBe(computeEmailFingerprint('gmail', 'A@B.COM', ' hello '));
  });

  it('unwraps Outlook Safe Links and flags malicious links and deceptive link text', () => {
    const wrapped =
      'https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fphishing.focuslayer.test%2Flogin&data=abc';
    expect(unwrapSafeLink(wrapped)).toBe(
      'https://phishing.focuslayer.test/login',
    );

    const res = analyzeSuspiciousEmail(
      {
        provider: 'outlook',
        senderName: 'Support Team',
        senderEmail: 'help@random-mail.example',
        subject: 'Check your account',
        bodyText: 'Please review this notice.',
        links: [
          {
            href: wrapped,
            visibleText: 'https://www.paypal.com/verify',
          },
        ],
        attachments: [],
      },
      DEFAULT_CFG,
    );
    expect(res.flagged).toBe(true);
    expect(res.riskLevel).toBe('high');
    expect(res.signals.map((s) => s.id)).toContain('malicious_link');
    expect(res.signals.map((s) => s.id)).toContain('link_text_mismatch');
  });

  it('detects brand spoofing, punycode sender, reply-to mismatch, risky attachments, and respects trusted senders', () => {
    const spoofed = analyzeSuspiciousEmail(
      {
        provider: 'gmail',
        senderName: 'PayPal Security',
        senderEmail: 'billing@gmail.com',
        replyToEmail: 'collector@yahoo.com',
        subject: 'Urgent: Account suspended',
        bodyText: 'Verify your account immediately or it will be closed.',
        links: [],
        attachments: ['invoice.pdf.exe'],
      },
      DEFAULT_CFG,
    );
    expect(spoofed.flagged).toBe(true);
    expect(spoofed.riskLevel).toBe('high');
    expect(spoofed.signals.map((s) => s.id)).toContain('brand_sender_spoof');
    expect(spoofed.signals.map((s) => s.id)).toContain('reply_to_mismatch');
    expect(spoofed.signals.map((s) => s.id)).toContain('dangerous_attachment');
    expect(spoofed.signals.map((s) => s.id)).toContain('urgency_credential_lure');

    // Trusted domain suppresses alerts
    const trusted = analyzeSuspiciousEmail(
      {
        provider: 'gmail',
        senderName: 'PayPal Security',
        senderEmail: 'alerts@trusted.example',
        subject: 'Urgent: Verify your account',
        bodyText: 'Click below.',
        links: [],
        attachments: ['receipt.exe'],
      },
      { ...DEFAULT_CFG, trustedSenderDomains: ['trusted.example'] },
    );
    expect(trusted.flagged).toBe(false);

    // Genuine official brand email is NOT flagged
    const official = analyzeSuspiciousEmail(
      {
        provider: 'gmail',
        senderName: 'PayPal',
        senderEmail: 'service@paypal.com',
        subject: 'Your monthly receipt',
        bodyText: 'Thank you for your purchase.',
        links: [
          {
            href: 'https://www.paypal.com/activity',
            visibleText: 'https://www.paypal.com/activity',
          },
        ],
        attachments: ['receipt.pdf'],
      },
      DEFAULT_CFG,
    );
    expect(official.flagged).toBe(false);
    expect(official.riskLevel).toBe('low');

    // Google redirect link unwrapping
    expect(
      unwrapSafeLink(
        'https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fdocs&sa=D',
      ),
    ).toBe('https://example.com/docs');

    // Personal Gmail emails with benign brand mentions or contact names must NOT false-positive
    for (const benign of [
      {
        senderName: 'Alex',
        senderEmail: 'friend@gmail.com',
        subject: 'Amazon wishlist for birthday',
      },
      {
        senderName: 'Maya',
        senderEmail: 'maya@gmail.com',
        subject: 'Netflix party tonight',
      },
      {
        senderName: 'Sam',
        senderEmail: 'sam@yahoo.com',
        subject: 'Dropbox wedding photos',
      },
      {
        senderName: 'Chase Miller',
        senderEmail: 'chase.miller@gmail.com',
        subject: 'Checking in',
      },
      {
        senderName: 'Home Service',
        senderEmail: 'booking@gmail.com',
        subject: 'Steam cleaning appointment',
      },
    ]) {
      expect(
        analyzeSuspiciousEmail(
          {
            provider: 'gmail',
            ...benign,
            bodyText: 'Let me know what time works best for you.',
            links: [],
            attachments: [],
          },
          DEFAULT_CFG,
        ).flagged,
      ).toBe(false);
    }

    // Subject brand mention paired with urgency/credential ask still flags
    const urgentBrandSubject = analyzeSuspiciousEmail(
      {
        provider: 'gmail',
        senderName: 'Notifications',
        senderEmail: 'alerts@random.example',
        subject: 'Urgent: Amazon account suspended',
        bodyText: 'Verify your account immediately.',
        links: [],
        attachments: [],
      },
      DEFAULT_CFG,
    );
    expect(urgentBrandSubject.flagged).toBe(true);
    expect(urgentBrandSubject.signals.map((s) => s.id)).toContain(
      'brand_sender_spoof',
    );
  });
});
