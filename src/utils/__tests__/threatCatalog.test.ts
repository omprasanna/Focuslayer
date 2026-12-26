import { describe, expect, it } from 'vitest';
import {
  KNOWN_CRYPTOMINER_DOMAINS,
  KNOWN_MALWARE_DOMAINS,
  KNOWN_PHISHING_DOMAINS,
  KNOWN_SCAM_DOMAINS,
  THREAT_BLOCK_DOMAINS,
  analyzeUrlThreat,
  detectBrowserThreatInterstitial,
  isPrivateOrLoopbackHost,
  lookupThreatDomain,
  lookupThreatUrlRule,
  sanitizeThreatUrl,
} from '../threatCatalog.ts';

describe('threatCatalog', () => {
  it('contains deduplicated lowercase threat domains across all 4 categories', () => {
    expect(KNOWN_PHISHING_DOMAINS.length).toBeGreaterThanOrEqual(15);
    expect(KNOWN_MALWARE_DOMAINS.length).toBeGreaterThanOrEqual(15);
    expect(KNOWN_CRYPTOMINER_DOMAINS.length).toBeGreaterThanOrEqual(20);
    expect(KNOWN_SCAM_DOMAINS.length).toBeGreaterThanOrEqual(12);
    expect(THREAT_BLOCK_DOMAINS.length).toBe(new Set(THREAT_BLOCK_DOMAINS).size);
    for (const domain of THREAT_BLOCK_DOMAINS) {
      expect(domain).toBe(domain.toLowerCase());
      expect(domain.includes('/')).toBe(false);
    }
  });

  it('matches catalog domains and subdomains via lookupThreatDomain', () => {
    expect(lookupThreatDomain('phishing.focuslayer.test')?.category).toBe(
      'phishing',
    );
    expect(lookupThreatDomain('cdn.coinhive.com')?.category).toBe('cryptominer');
    expect(lookupThreatDomain('sub.malware.focuslayer.test')?.category).toBe(
      'malware',
    );
    expect(lookupThreatDomain('www.scam.focuslayer.test')?.category).toBe('scam');
    expect(lookupThreatDomain('wikipedia.org')).toBeNull();
  });

  it('skips private/loopback hosts and strips query/hash/credentials in sanitizeThreatUrl', () => {
    expect(isPrivateOrLoopbackHost('localhost')).toBe(true);
    expect(isPrivateOrLoopbackHost('127.0.0.1')).toBe(true);
    expect(isPrivateOrLoopbackHost('10.0.0.5')).toBe(true);
    expect(isPrivateOrLoopbackHost('192.168.1.10')).toBe(true);
    expect(isPrivateOrLoopbackHost('172.16.0.1')).toBe(true);
    expect(isPrivateOrLoopbackHost('printer.local')).toBe(true);
    expect(isPrivateOrLoopbackHost('8.8.8.8')).toBe(false);

    expect(
      analyzeUrlThreat('http://127.0.0.1:3000/login?next=paypal'),
    ).toBeNull();
    expect(
      analyzeUrlThreat('http://localhost:5173/account/verify'),
    ).toBeNull();
    expect(
      sanitizeThreatUrl('https://paypal.com@evil.example/login?token=secret#top'),
    ).toBe('https://evil.example/login');
  });

  it('detects all heuristic threat patterns without flagging legitimate/dev hosts', () => {
    expect(analyzeUrlThreat('https://paypal.com@evil.example/auth')).toMatchObject({
      category: 'phishing',
      rule: 'userinfo_spoof',
      severity: 'high',
    });
    expect(
      analyzeUrlThreat('https://xn--pypal-4ve.example/login'),
    ).toMatchObject({
      category: 'phishing',
      rule: 'punycode_homograph',
    });
    expect(analyzeUrlThreat('https://paypa1-security.example/')).toMatchObject({
      category: 'phishing',
      rule: 'brand_impersonation',
    });
    expect(
      analyzeUrlThreat('https://paypal-verify-login.example/signin'),
    ).toMatchObject({
      category: 'phishing',
      rule: 'brand_impersonation',
    });
    expect(analyzeUrlThreat('http://203.0.113.42/login/verify')).toMatchObject({
      category: 'phishing',
      rule: 'ip_credential_lure',
    });
    expect(
      analyzeUrlThreat('https://cdn.example/downloads/chrome-update-setup.exe'),
    ).toMatchObject({
      category: 'malware',
      rule: 'suspicious_download',
    });
    expect(
      analyzeUrlThreat('https://alert.example/your-pc-is-infected-call-now'),
    ).toMatchObject({
      category: 'scam',
      rule: 'scam_pattern',
      severity: 'medium',
    });

    // Benign official & developer hosts must never trigger false positives
    expect(analyzeUrlThreat('https://www.paypal.com/signin')).toBeNull();
    expect(analyzeUrlThreat('https://github.com/paypal/paypal-js/login')).toBeNull();
    expect(analyzeUrlThreat('https://en.wikipedia.org/wiki/PayPal')).toBeNull();
    expect(analyzeUrlThreat('https://stackoverflow.com/questions/123')).toBeNull();
    expect(
      analyzeUrlThreat('https://paypal-verify-login.example/signin', {
        enabled: true,
        blockPhishing: true,
        blockMalware: true,
        blockCryptominers: true,
        blockScams: true,
        enableHeuristics: false,
      }),
    ).toBeNull();
  });

  it('matches path-specific browser security testground URLs while keeping root pages accessible', () => {
    expect(
      lookupThreatUrlRule('https://demo.smartscreen.msft.net/phishingdemo.html')
        ?.category,
    ).toBe('phishing');
    expect(
      lookupThreatUrlRule('https://demo.smartscreen.msft.net/malwaredemo.html')
        ?.category,
    ).toBe('malware');
    expect(
      lookupThreatUrlRule('https://demo.smartscreen.msft.net/puademo.html')
        ?.category,
    ).toBe('scam');
    expect(
      lookupThreatUrlRule('https://demo.smartscreen.msft.net/'),
    ).toBeNull();
    expect(
      analyzeUrlThreat('https://itisatrap.org/firefox/its-a-trap.html'),
    ).toMatchObject({ category: 'phishing', rule: 'catalog_url' });
    expect(
      analyzeUrlThreat('https://testsafebrowsing.appspot.com/s/malware.html'),
    ).toMatchObject({ category: 'malware', rule: 'catalog_url' });
  });

  it('detects Edge SmartScreen, Chrome Safe Browsing, and Firefox Safe Browsing interstitials', () => {
    expect(
      detectBrowserThreatInterstitial(
        'https://demo.smartscreen.msft.net/phishingdemo.html',
        'Reported Unsafe Site: Navigation Blocked',
      ),
    ).toMatchObject({
      domain: 'demo.smartscreen.msft.net',
      category: 'phishing',
      rule: 'browser_interstitial',
    });
    expect(
      detectBrowserThreatInterstitial(
        'https://bad.example/dl',
        'The site ahead contains malware',
      ),
    ).toMatchObject({
      category: 'malware',
      rule: 'browser_interstitial',
    });
    expect(
      detectBrowserThreatInterstitial(
        'https://sketchy.example/',
        'Suspected unwanted software site',
      ),
    ).toMatchObject({
      category: 'scam',
      rule: 'browser_interstitial',
    });
    expect(
      detectBrowserThreatInterstitial(
        'https://demo.smartscreen.msft.net/',
        'UrlRep - Microsoft Defender Testground',
      ),
    ).toBeNull();
    // Substring matches inside ordinary article/blog titles must NOT false-positive
    expect(
      detectBrowserThreatInterstitial(
        'https://blog.example.com/safe-browsing-help',
        'How to fix a Deceptive site ahead warning - Security Blog',
      ),
    ).toBeNull();
    expect(
      detectBrowserThreatInterstitial(
        'https://video.example.com/watch',
        'Top 10 Most Dangerous Sites on Earth',
      ),
    ).toBeNull();
    expect(
      detectBrowserThreatInterstitial(
        'https://docs.example.com/edge',
        'Understanding Reported Unsafe Site alerts in Edge',
      ),
    ).toBeNull();
  });
});
