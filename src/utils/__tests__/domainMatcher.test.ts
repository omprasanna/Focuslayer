import { describe, expect, it } from 'vitest';
import type { CustomBlockEntry, DomainExceptionEntry } from '../../types/index.ts';
import {
  evaluateCustomBlockForUrl,
  extractRegistrableHost,
  matchesDomainRule,
  normalizeDomainInput,
  validateExternalRedirectUrl,
} from '../domainMatcher.ts';

const NOW_ISO = '2026-12-25T10:00:00.000Z';

function makeBlock(
  overrides: Partial<CustomBlockEntry> & Pick<CustomBlockEntry, 'id' | 'domain'>,
): CustomBlockEntry {
  return {
    matchSubdomains: true,
    redirectUrl: null,
    enabled: true,
    createdAt: NOW_ISO,
    ...overrides,
  };
}

function makeException(
  overrides: Partial<DomainExceptionEntry> & Pick<DomainExceptionEntry, 'id' | 'domain'>,
): DomainExceptionEntry {
  return {
    matchSubdomains: true,
    enabled: true,
    createdAt: NOW_ISO,
    ...overrides,
  };
}

describe('domainMatcher', () => {
  it('normalizes bare domains, wildcards, www prefixes, and full URLs with paths', () => {
    expect(normalizeDomainInput('ESPN.COM')).toEqual({ ok: true, domain: 'espn.com' });
    expect(normalizeDomainInput('*.www.espn.com')).toEqual({ ok: true, domain: 'espn.com' });
    expect(normalizeDomainInput('https://www.espn.com/nba/scores/?foo=bar')).toEqual({
      ok: true,
      domain: 'espn.com',
      pathPrefix: '/nba/scores',
    });
    expect(normalizeDomainInput('news.ycombinator.com/newest/')).toEqual({
      ok: true,
      domain: 'news.ycombinator.com',
      pathPrefix: '/newest',
    });
  });

  it('rejects empty, malformed, and unsafe scheme inputs', () => {
    for (const bad of [
      '',
      '   ',
      'chrome://extensions',
      'chrome-extension://abc/options.html',
      'about:blank',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      '//evil.example/path',
      'not a domain',
      'localhost',
    ]) {
      expect(normalizeDomainInput(bad).ok, `Expected "${bad}" to fail`).toBe(false);
    }
  });

  it('validates external redirect URLs strictly as http(s)', () => {
    expect(validateExternalRedirectUrl('https://en.wikipedia.org/wiki/Focus')).toEqual({
      ok: true,
      url: 'https://en.wikipedia.org/wiki/Focus',
    });
    expect(validateExternalRedirectUrl('http://example.com')).toEqual({
      ok: true,
      url: 'http://example.com/',
    });

    for (const bad of [
      '',
      'javascript:alert(1)',
      'data:text/html,x',
      'file:///C:/test.html',
      'chrome://newtab',
      '//evil.example/',
      'example.com',
    ]) {
      expect(validateExternalRedirectUrl(bad).ok, `Expected "${bad}" to fail`).toBe(false);
    }
  });

  it('extracts registrable host only for http(s) URLs', () => {
    expect(extractRegistrableHost('https://www.Example.com/page')).toBe('example.com');
    expect(extractRegistrableHost('https://sub.example.com/')).toBe('sub.example.com');
    expect(extractRegistrableHost('chrome://extensions')).toBeNull();
    expect(extractRegistrableHost('about:blank')).toBeNull();
    expect(extractRegistrableHost('not-a-url')).toBeNull();
  });

  it('respects matchSubdomains and pathPrefix boundaries accurately', () => {
    expect(
      matchesDomainRule('https://nba.espn.com/scores', {
        domain: 'espn.com',
        matchSubdomains: true,
      }),
    ).toBe(true);
    expect(
      matchesDomainRule('https://nba.espn.com/scores', {
        domain: 'espn.com',
        matchSubdomains: false,
      }),
    ).toBe(false);
    expect(
      matchesDomainRule('https://www.espn.com/nba/scores/game', {
        domain: 'espn.com',
        matchSubdomains: false,
        pathPrefix: '/nba/scores',
      }),
    ).toBe(true);
    expect(
      matchesDomainRule('https://www.espn.com/nba/scoresheet', {
        domain: 'espn.com',
        matchSubdomains: true,
        pathPrefix: '/nba/scores',
      }),
    ).toBe(false);
  });

  it('gives enabled exceptions precedence, prefers more specific block rules, and prevents redirect loops', () => {
    const blocklist: CustomBlockEntry[] = [
      makeBlock({
        id: 'broad',
        domain: 'espn.com',
        redirectUrl: 'https://en.wikipedia.org/',
      }),
      makeBlock({
        id: 'specific',
        domain: 'espn.com',
        pathPrefix: '/fantasy',
        redirectUrl: 'https://calendar.google.com/',
      }),
      makeBlock({
        id: 'self-loop',
        domain: 'news.example.com',
        redirectUrl: 'https://news.example.com/front',
      }),
    ];
    const exceptions: DomainExceptionEntry[] = [
      makeException({ id: 'ex-scores', domain: 'espn.com', pathPrefix: '/scores' }),
      makeException({ id: 'ex-docs', domain: 'docs.espn.com', matchSubdomains: false }),
    ];

    expect(
      evaluateCustomBlockForUrl('https://espn.com/scores/nba', blocklist, exceptions),
    ).toMatchObject({ blocked: false, exemptedBy: { id: 'ex-scores' } });

    expect(
      evaluateCustomBlockForUrl('https://docs.espn.com/', blocklist, exceptions),
    ).toMatchObject({ blocked: false, exemptedBy: { id: 'ex-docs' } });

    expect(
      evaluateCustomBlockForUrl('https://espn.com/fantasy/team', blocklist, exceptions),
    ).toMatchObject({
      blocked: true,
      entry: { id: 'specific' },
      effectiveRedirectUrl: 'https://calendar.google.com/',
    });

    // Self-loop redirect falls back to null (FocusLayer Blocked Page)
    expect(
      evaluateCustomBlockForUrl('https://news.example.com/', blocklist, exceptions),
    ).toMatchObject({
      blocked: true,
      entry: { id: 'self-loop' },
      effectiveRedirectUrl: null,
    });

    // Paused disables enforcement cleanly
    expect(
      evaluateCustomBlockForUrl('https://espn.com/', blocklist, exceptions, true),
    ).toEqual({ blocked: false });
  });

  it('bypasses custom block only while a temporary site unlock is active', () => {
    const blocklist: CustomBlockEntry[] = [
      makeBlock({ id: 'b-espn', domain: 'espn.com', redirectUrl: null }),
    ];
    const nowMs = Date.parse(NOW_ISO);
    const activeUnlock = {
      domain: 'espn.com',
      unlockedAt: NOW_ISO,
      expiresAt: nowMs + 60_000,
    };
    const expiredUnlock = {
      domain: 'espn.com',
      unlockedAt: NOW_ISO,
      expiresAt: nowMs - 1000,
    };

    expect(
      evaluateCustomBlockForUrl('https://nba.espn.com/', blocklist, [], false, [activeUnlock], nowMs),
    ).toMatchObject({ blocked: false, tempUnlock: { domain: 'espn.com' } });

    expect(
      evaluateCustomBlockForUrl('https://nba.espn.com/', blocklist, [], false, [expiredUnlock], nowMs),
    ).toMatchObject({ blocked: true, entry: { id: 'b-espn' } });
  });
});
