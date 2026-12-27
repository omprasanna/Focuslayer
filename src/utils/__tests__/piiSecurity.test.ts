import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../crypto.ts';
import {
  auditBreachedDomains,
  checkLocalPasswordHygiene,
  computePiiLeakFingerprint,
  detectPiiInText,
  detectPiiInUrl,
  isPrivateOrLoopbackHost,
  isValidLuhn,
  lookupKnownBreachForDomain,
  maskIdentityValue,
  matchMonitoredIdentitiesInText,
  normalizeIdentityValue,
} from '../piiSecurity.ts';

describe('piiSecurity', () => {
  describe('isPrivateOrLoopbackHost', () => {
    it('recognizes loopback and RFC1918 private hosts', () => {
      expect(isPrivateOrLoopbackHost('localhost')).toBe(true);
      expect(isPrivateOrLoopbackHost('app.localhost')).toBe(true);
      expect(isPrivateOrLoopbackHost('127.0.0.1')).toBe(true);
      expect(isPrivateOrLoopbackHost('::1')).toBe(true);
      expect(isPrivateOrLoopbackHost('[::1]')).toBe(true);
      expect(isPrivateOrLoopbackHost('10.0.0.5')).toBe(true);
      expect(isPrivateOrLoopbackHost('192.168.1.10')).toBe(true);
      expect(isPrivateOrLoopbackHost('172.16.0.1')).toBe(true);
      expect(isPrivateOrLoopbackHost('172.31.255.1')).toBe(true);
      expect(isPrivateOrLoopbackHost('printer.local')).toBe(true);
    });

    it('returns false for public hosts', () => {
      expect(isPrivateOrLoopbackHost('example.com')).toBe(false);
      expect(isPrivateOrLoopbackHost('172.32.0.1')).toBe(false);
      expect(isPrivateOrLoopbackHost('8.8.8.8')).toBe(false);
    });
  });

  describe('isValidLuhn', () => {
    it('accepts valid card numbers and rejects invalid/repeated ones', () => {
      expect(isValidLuhn('4111111111111111')).toBe(true);
      expect(isValidLuhn('4242 4242 4242 4242')).toBe(true);
      expect(isValidLuhn('4111111111111112')).toBe(false);
      expect(isValidLuhn('0000000000000000')).toBe(false);
      expect(isValidLuhn('12345')).toBe(false);
    });
  });

  describe('normalizeIdentityValue & maskIdentityValue', () => {
    it('normalizes and masks emails and phone numbers', () => {
      expect(normalizeIdentityValue('email', '  Alice@Example.COM ')).toBe(
        'alice@example.com',
      );
      expect(normalizeIdentityValue('email', 'not-an-email')).toBeNull();
      expect(maskIdentityValue('email', 'Alice@Example.com')).toBe(
        'a***@example.com',
      );

      expect(normalizeIdentityValue('phone', '+1 (555) 234-5678')).toBe(
        '15552345678',
      );
      expect(normalizeIdentityValue('phone', '123')).toBeNull();
      expect(maskIdentityValue('phone', '+1 (555) 234-5678')).toBe(
        '***-***-5678',
      );
    });
  });

  describe('detectPiiInText', () => {
    it('detects Luhn-verified card numbers without leaking raw digits', () => {
      const results = detectPiiInText('Pay using 4242-4242-4242-4242 please');
      const card = results.find((r) => r.type === 'credit_card');
      expect(card).toBeDefined();
      expect(card?.severity).toBe('high');
      expect(card?.redactedPreview).toBe('****-****-****-4242');
      expect(JSON.stringify(card)).not.toContain('4242-4242-4242-4242');
    });

    it('detects valid US SSNs and rejects invalid area/group/serial', () => {
      const valid = detectPiiInText('SSN: 123-45-6789');
      expect(valid.some((r) => r.type === 'ssn' && r.redactedPreview === '***-**-6789')).toBe(true);

      expect(detectPiiInText('000-45-6789')).toEqual([]);
      expect(detectPiiInText('666-45-6789')).toEqual([]);
      expect(detectPiiInText('912-45-6789')).toEqual([]);
      expect(detectPiiInText('123-00-6789')).toEqual([]);
      expect(detectPiiInText('123-45-0000')).toEqual([]);
    });

    it('detects API keys and private key headers with masking', () => {
      const awsKey = 'AKIAIOSFODNN7EXAMPLE';
      const ghToken = 'ghp_1234567890abcdefghijklmnopqrstuvwxyz1234';
      const openaiKey = 'sk-proj-abcdefghijklmnopqrstuvwxyz123456';
      const googleKey = 'AIzaSyDummyKeyValue1234567890abcdefghij';
      const pem = '-----BEGIN RSA PRIVATE KEY-----\nabc';

      const res = detectPiiInText(
        `${awsKey} ${ghToken} ${openaiKey} ${googleKey} ${pem}`,
      );
      expect(res.some((r) => r.type === 'private_key')).toBe(true);
      expect(res.some((r) => r.type === 'api_key' && r.redactedPreview.startsWith('AKIA'))).toBe(true);
      expect(res.some((r) => r.type === 'api_key' && r.redactedPreview.startsWith('ghp_'))).toBe(true);
      expect(res.some((r) => r.type === 'api_key' && r.redactedPreview.startsWith('sk-'))).toBe(true);
      expect(res.some((r) => r.type === 'api_key' && r.redactedPreview.startsWith('AIza'))).toBe(true);

      const serialized = JSON.stringify(res);
      expect(serialized).not.toContain(awsKey);
      expect(serialized).not.toContain(ghToken);
      expect(serialized).not.toContain(openaiKey);
      expect(serialized).not.toContain(googleKey);
    });

    it('avoids false positives on Luhn-valid Unix timestamps and ISBN-13s', () => {
      const luhnTs = Array.from({ length: 10 }, (_, d) => `176681000000${d}`).find(
        isValidLuhn,
      )!;
      const luhnIsbn = Array.from({ length: 10 }, (_, d) => `978030640615${d}`).find(
        isValidLuhn,
      )!;
      expect(isValidLuhn(luhnTs)).toBe(true);
      expect(isValidLuhn(luhnIsbn)).toBe(true);
      expect(detectPiiInText(`ts=${luhnTs} isbn=${luhnIsbn}`)).toEqual([]);
    });
  });

  describe('detectPiiInUrl', () => {
    it('flags sensitive query and hash parameters while skipping localhost', () => {
      const hits = detectPiiInUrl(
        'https://example.com/login?password=supersecret&email=alice@example.com#?access_token=tok123',
      );
      expect(hits.some((h) => h.redactedPreview === 'password=***')).toBe(true);
      expect(hits.some((h) => h.redactedPreview === 'email=a***@example.com')).toBe(true);
      expect(hits.some((h) => h.redactedPreview === 'access_token=***')).toBe(true);
      expect(JSON.stringify(hits)).not.toContain('supersecret');
      expect(JSON.stringify(hits)).not.toContain('tok123');

      expect(
        detectPiiInUrl('http://localhost:3000/login?password=dev'),
      ).toEqual([]);
      expect(detectPiiInUrl('chrome://settings?password=1')).toEqual([]);
      expect(
        detectPiiInUrl('https://trello.example/board?card=birthday-123'),
      ).toEqual([]);
    });

    it('detects Luhn card numbers placed in arbitrary query param names', () => {
      const hits = detectPiiInUrl(
        'https://example.com/checkout?ref=4242424242424242',
      );
      expect(hits.some((h) => h.type === 'credit_card')).toBe(true);
    });
  });

  describe('matchMonitoredIdentitiesInText', () => {
    it('matches hashed email and phone values without storing plaintext', async () => {
      const emailHash = await sha256Hex('alice@example.com');
      const phoneHash = await sha256Hex('15552345678');
      const identities = [
        {
          id: 'id-1',
          kind: 'email' as const,
          maskedLabel: 'a***@example.com',
          valueHash: emailHash,
          createdAt: '2026-12-26T00:00:00.000Z',
        },
        {
          id: 'id-2',
          kind: 'phone' as const,
          maskedLabel: '***-***-5678',
          valueHash: phoneHash,
          createdAt: '2026-12-26T00:00:00.000Z',
        },
      ];

      const matched = await matchMonitoredIdentitiesInText(
        'Contact Alice@Example.com or +1 (555) 234-5678',
        identities,
      );
      expect(matched).toHaveLength(2);
      expect(matched.map((m) => m.redactedPreview)).toEqual([
        'a***@example.com',
        '***-***-5678',
      ]);
    });
  });

  describe('breach audit & fingerprint', () => {
    it('cross-references visited and monitored email domains against known breaches', () => {
      expect(lookupKnownBreachForDomain('sub.dropbox.com')?.name).toBe('Dropbox');
      expect(lookupKnownBreachForDomain('safe-unknown.example')).toBeNull();

      const audit = auditBreachedDomains(
        ['linkedin.com', 'unknown.example'],
        ['yahoo.com'],
      );
      expect(audit.map((m) => m.domain)).toEqual(['yahoo.com', 'linkedin.com']);
      expect(audit[0]?.source).toBe('monitored_email');
      expect(audit[1]?.source).toBe('visited');
    });

    it('produces stable deterministic fingerprints scoped by optional detail', () => {
      expect(
        computePiiLeakFingerprint('Example.COM', 'api_key', 'form_input'),
      ).toBe(computePiiLeakFingerprint('example.com', 'api_key', 'form_input'));
      expect(
        computePiiLeakFingerprint('example.com', 'url_pii', 'url', 'password=***'),
      ).not.toBe(
        computePiiLeakFingerprint(
          'example.com',
          'url_pii',
          'url',
          'email=a***@example.com',
        ),
      );
    });
  });

  describe('checkLocalPasswordHygiene', () => {
    it('flags common passwords and rewards strong unique passwords', () => {
      const weak = checkLocalPasswordHygiene('password123');
      expect(weak.isCommon).toBe(true);
      expect(weak.score).toBe(0);

      const strong = checkLocalPasswordHygiene('Tr0ub4dor&Horse#2026!');
      expect(strong.isCommon).toBe(false);
      expect(strong.score).toBe(4);
      expect(strong.verdict).toBe('Very strong');
    });
  });
});
