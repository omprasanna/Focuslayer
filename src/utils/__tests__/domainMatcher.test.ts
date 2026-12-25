import { describe, expect, it } from 'vitest';
import type { CustomBlockEntry, DomainExceptionEntry } from '../../types/index.ts';
import {
  evaluateCustomBlockForUrl,
  extractRegistrableHost,
  isLocalhostUrl,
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
    ).toMatchObject({ blocked: true, reason: 'blocklist', entry: { id: 'b-espn' } });
  });

  it('detects localhost loopback URLs strictly for http(s)', () => {
    expect(isLocalhostUrl('http://localhost:3000/app')).toBe(true);
    expect(isLocalhostUrl('https://localhost/')).toBe(true);
    expect(isLocalhostUrl('http://127.0.0.1:8080/')).toBe(true);
    expect(isLocalhostUrl('http://[::1]:5173/')).toBe(true);
    expect(isLocalhostUrl('http://localhost.example.com/')).toBe(false);
    expect(isLocalhostUrl('https://example.com/localhost')).toBe(false);
    expect(isLocalhostUrl('chrome://localhost')).toBe(false);
  });

  it('enforces Whitelist-Only Mode with exceptions, temp unlocks, localhost toggle, pause, and redirect loop guard', () => {
    const blocklist: CustomBlockEntry[] = [
      makeBlock({ id: 'b-x', domain: 'x.com', redirectUrl: null }),
    ];
    const exceptions: DomainExceptionEntry[] = [
      makeException({ id: 'e-wiki', domain: 'wikipedia.org' }),
    ];
    const nowMs = Date.parse(NOW_ISO);
    const activeUnlock = {
      domain: 'github.com',
      unlockedAt: NOW_ISO,
      expiresAt: nowMs + 60_000,
    };
    const wlConfig = {
      enabled: true,
      allowLocalhost: true,
      redirectUrl: 'https://focus.example.org/home',
    };

    // Unlisted site blocked with reason whitelist_only and redirect URL
    expect(
      evaluateCustomBlockForUrl('https://news.example.com/', blocklist, exceptions, false, [activeUnlock], nowMs, wlConfig),
    ).toEqual({
      blocked: true,
      reason: 'whitelist_only',
      domain: 'news.example.com',
      effectiveRedirectUrl: 'https://focus.example.org/home',
    });

    // Redirect target host itself is allowed to prevent infinite redirect loop
    expect(
      evaluateCustomBlockForUrl('https://focus.example.org/home', blocklist, exceptions, false, [], nowMs, wlConfig),
    ).toEqual({ blocked: false });

    // Exception and active temp unlock bypass Whitelist-Only Mode
    expect(
      evaluateCustomBlockForUrl('https://en.wikipedia.org/wiki/Focus', blocklist, exceptions, false, [], nowMs, wlConfig),
    ).toMatchObject({ blocked: false, exemptedBy: { id: 'e-wiki' } });
    expect(
      evaluateCustomBlockForUrl('https://github.com/org/repo', blocklist, exceptions, false, [activeUnlock], nowMs, wlConfig),
    ).toMatchObject({ blocked: false, tempUnlock: { domain: 'github.com' } });

    // Localhost allowed when allowLocalhost=true, blocked when false
    expect(
      evaluateCustomBlockForUrl('http://localhost:5173/', blocklist, exceptions, false, [], nowMs, wlConfig),
    ).toEqual({ blocked: false });
    expect(
      evaluateCustomBlockForUrl('http://localhost:5173/', blocklist, exceptions, false, [], nowMs, {
        ...wlConfig,
        allowLocalhost: false,
      }),
    ).toMatchObject({ blocked: true, reason: 'whitelist_only', domain: 'localhost' });

    // Explicit blocklist entry still wins over whitelist_only reason
    expect(
      evaluateCustomBlockForUrl('https://x.com/home', blocklist, exceptions, false, [], nowMs, wlConfig),
    ).toMatchObject({ blocked: true, reason: 'blocklist', entry: { id: 'b-x' } });

    // Blocklist redirect to a non-whitelisted host falls back to null; whitelisted target is preserved
    const blockWithUnlistedRedirect: CustomBlockEntry[] = [
      makeBlock({ id: 'b-r1', domain: 'reddit.com', redirectUrl: 'https://unlisted.example.net/' }),
      makeBlock({ id: 'b-r2', domain: 'hn.example.com', redirectUrl: 'https://en.wikipedia.org/wiki/Main_Page' }),
    ];
    expect(
      evaluateCustomBlockForUrl('https://reddit.com/', blockWithUnlistedRedirect, exceptions, false, [], nowMs, wlConfig),
    ).toMatchObject({ blocked: true, reason: 'blocklist', effectiveRedirectUrl: null });
    expect(
      evaluateCustomBlockForUrl('https://hn.example.com/', blockWithUnlistedRedirect, exceptions, false, [], nowMs, wlConfig),
    ).toMatchObject({
      blocked: true,
      reason: 'blocklist',
      effectiveRedirectUrl: 'https://en.wikipedia.org/wiki/Main_Page',
    });

    // Paused bypasses Whitelist-Only Mode
    expect(
      evaluateCustomBlockForUrl('https://news.example.com/', blocklist, exceptions, true, [], nowMs, wlConfig),
    ).toEqual({ blocked: false });
  });

  it('enforces scheduled browser-wide blocks and scheduled Whitelist-Only Mode with proper precedence and loop guards', () => {
    const blocklist: CustomBlockEntry[] = [
      makeBlock({ id: 'b-x', domain: 'x.com', redirectUrl: null }),
    ];
    const exceptions: DomainExceptionEntry[] = [
      makeException({ id: 'e-docs', domain: 'docs.espn.com' }),
    ];
    const nowMs = Date.parse(NOW_ISO);
    const activeUnlock = {
      domain: 'netflix.com',
      unlockedAt: NOW_ISO,
      expiresAt: nowMs + 60_000,
    };
    const scheduled = {
      scheduleName: 'Deep Work',
      blockedDomains: [
        {
          domain: 'espn.com',
          matchSubdomains: true,
          redirectUrl: 'https://en.wikipedia.org/',
        },
        {
          domain: 'netflix.com',
          matchSubdomains: true,
          redirectUrl: 'https://www.netflix.com/browse',
        },
        {
          domain: 'x.com',
          matchSubdomains: true,
          redirectUrl: 'https://en.wikipedia.org/',
        },
      ],
      enableWhitelistOnly: false,
    };

    // Scheduled domain match returns scheduled_block + scheduleName + redirect
    expect(
      evaluateCustomBlockForUrl('https://www.espn.com/nba', blocklist, exceptions, false, [activeUnlock], nowMs, undefined, scheduled),
    ).toEqual({
      blocked: true,
      reason: 'scheduled_block',
      entry: scheduled.blockedDomains[0],
      scheduleName: 'Deep Work',
      domain: 'espn.com',
      effectiveRedirectUrl: 'https://en.wikipedia.org/',
    });

    // Website exception & active temp unlock bypass scheduled block
    expect(
      evaluateCustomBlockForUrl('https://docs.espn.com/', blocklist, exceptions, false, [activeUnlock], nowMs, undefined, scheduled),
    ).toMatchObject({ blocked: false, exemptedBy: { id: 'e-docs' } });
    expect(
      evaluateCustomBlockForUrl('https://netflix.com/watch', blocklist, exceptions, false, [activeUnlock], nowMs, undefined, scheduled),
    ).toMatchObject({ blocked: false, tempUnlock: { domain: 'netflix.com' } });

    // Self-loop redirect on scheduled rule falls back to null (FocusLayer Blocked Page)
    expect(
      evaluateCustomBlockForUrl('https://netflix.com/watch', blocklist, exceptions, false, [], nowMs, undefined, scheduled),
    ).toMatchObject({
      blocked: true,
      reason: 'scheduled_block',
      scheduleName: 'Deep Work',
      effectiveRedirectUrl: null,
    });

    // Explicit custom blocklist entry wins over scheduled_block
    expect(
      evaluateCustomBlockForUrl('https://x.com/home', blocklist, exceptions, false, [], nowMs, undefined, scheduled),
    ).toMatchObject({
      blocked: true,
      reason: 'blocklist',
      entry: { id: 'b-x' },
    });

    // Scheduled Whitelist-Only Mode blocks unlisted sites with scheduleName while keeping localhost allowed
    const scheduledWl = {
      scheduleName: 'Study Sprint',
      enableWhitelistOnly: true,
    };
    expect(
      evaluateCustomBlockForUrl('https://reddit.com/', [], exceptions, false, [], nowMs, undefined, scheduledWl),
    ).toMatchObject({
      blocked: true,
      reason: 'whitelist_only',
      scheduleName: 'Study Sprint',
      domain: 'reddit.com',
    });
    expect(
      evaluateCustomBlockForUrl('http://localhost:3000/', [], exceptions, false, [], nowMs, undefined, scheduledWl),
    ).toEqual({ blocked: false });
  });

  it('evaluates adult content blocking with allowExceptions toggle, temp unlocks, and redirect loop guards', () => {
    const nowMs = Date.parse(NOW_ISO);
    const exceptions: DomainExceptionEntry[] = [
      makeException({ id: 'e-adult', domain: 'rule34.xxx' }),
    ];
    const activeUnlock = {
      domain: 'pornhub.com',
      unlockedAt: NOW_ISO,
      expiresAt: nowMs + 60_000,
    };
    const adultCfg = {
      enabled: true,
      blockAdultDomains: true,
      blockAdultTlds: true,
      blockExplicitKeywords: true,
      enforceSafeSearch: true,
      allowExceptions: true,
      redirectUrl: 'https://en.wikipedia.org/',
    };

    // Matched adult domain redirects cleanly
    expect(
      evaluateCustomBlockForUrl('https://www.xvideos.com/', [], exceptions, false, [], nowMs, undefined, undefined, adultCfg),
    ).toEqual({
      blocked: true,
      reason: 'adult_content',
      matchType: 'domain',
      domain: 'xvideos.com',
      effectiveRedirectUrl: 'https://en.wikipedia.org/',
    });

    // Website Exception overrides when allowExceptions=true
    expect(
      evaluateCustomBlockForUrl('https://rule34.xxx/', [], exceptions, false, [], nowMs, undefined, undefined, adultCfg),
    ).toMatchObject({ blocked: false, exemptedBy: { id: 'e-adult' } });

    // Website Exception is ignored when allowExceptions=false
    expect(
      evaluateCustomBlockForUrl(
        'https://rule34.xxx/',
        [],
        exceptions,
        false,
        [],
        nowMs,
        undefined,
        undefined,
        { ...adultCfg, allowExceptions: false },
      ),
    ).toMatchObject({ blocked: true, reason: 'adult_content', matchType: 'domain' });

    // Active temporary unlock bypasses adult filter
    expect(
      evaluateCustomBlockForUrl('https://www.pornhub.com/', [], exceptions, false, [activeUnlock], nowMs, undefined, undefined, adultCfg),
    ).toMatchObject({ blocked: false, tempUnlock: { domain: 'pornhub.com' } });

    // Redirect target pointing to an adult site is loop-guarded to null
    expect(
      evaluateCustomBlockForUrl(
        'https://www.xvideos.com/',
        [],
        exceptions,
        false,
        [],
        nowMs,
        undefined,
        undefined,
        { ...adultCfg, redirectUrl: 'https://pornhub.com/' },
      ),
    ).toMatchObject({ blocked: true, reason: 'adult_content', effectiveRedirectUrl: null });

    // Whitelist-Only redirectUrl pointing to an adult site is also loop-guarded to null
    expect(
      evaluateCustomBlockForUrl(
        'https://news.example.com/',
        [],
        exceptions,
        false,
        [],
        nowMs,
        {
          enabled: true,
          allowLocalhost: true,
          redirectUrl: 'https://pornhub.com/',
        },
        undefined,
        adultCfg,
      ),
    ).toMatchObject({ blocked: true, reason: 'whitelist_only', effectiveRedirectUrl: null });
  });

  it('enforces Threat Protection with allowExceptions override and redirect loop guard', () => {
    const nowMs = Date.parse(NOW_ISO);
    const threatCfg = {
      enabled: true,
      blockPhishing: true,
      blockMalware: true,
      blockCryptominers: true,
      blockScams: true,
      enableHeuristics: true,
      allowExceptions: true,
      showAlerts: true,
    };
    const exceptions: DomainExceptionEntry[] = [
      makeException({ id: 'e-phish', domain: 'phishing.focuslayer.test' }),
    ];

    expect(
      evaluateCustomBlockForUrl(
        'https://phishing.focuslayer.test/login',
        [],
        exceptions,
        false,
        [],
        nowMs,
        undefined,
        undefined,
        undefined,
        threatCfg,
      ),
    ).toMatchObject({ blocked: false, exemptedBy: { id: 'e-phish' } });

    expect(
      evaluateCustomBlockForUrl(
        'https://phishing.focuslayer.test/login',
        [],
        exceptions,
        false,
        [],
        nowMs,
        undefined,
        undefined,
        undefined,
        { ...threatCfg, allowExceptions: false },
      ),
    ).toMatchObject({
      blocked: true,
      reason: 'threat',
      threatCategory: 'phishing',
      effectiveRedirectUrl: null,
    });

    // Blocklist entry redirecting to a flagged threat URL falls back to null
    expect(
      evaluateCustomBlockForUrl(
        'https://distracting.example/',
        [
          makeBlock({
            id: 'b-distract',
            domain: 'distracting.example',
            redirectUrl: 'https://malware.focuslayer.test/',
          }),
        ],
        [],
        false,
        [],
        nowMs,
        undefined,
        undefined,
        undefined,
        threatCfg,
      ),
    ).toMatchObject({
      blocked: true,
      reason: 'blocklist',
      effectiveRedirectUrl: null,
    });
  });
});
