import { describe, expect, it } from 'vitest';
import {
  TRACKER_CATALOG,
  TRACKING_QUERY_PARAMS,
  classifyTrackerRequest,
  detectTrackingParams,
  getRegistrableSite,
  isThirdPartyRequest,
  lookupTrackerDomain,
} from '../trackerCatalog.ts';

describe('trackerCatalog', () => {
  it('has deduplicated lowercase bare tracker domains across all 5 categories', () => {
    expect(TRACKER_CATALOG.length).toBeGreaterThanOrEqual(60);
    const domains = TRACKER_CATALOG.map((e) => e.domain);
    expect(new Set(domains).size).toBe(domains.length);
    for (const domain of domains) {
      expect(domain).toBe(domain.toLowerCase());
      expect(domain).not.toMatch(/^www\.|\s|\/|:/);
    }
    expect(TRACKING_QUERY_PARAMS).toContain('utm_source');
    expect(TRACKING_QUERY_PARAMS).toContain('fbclid');
  });

  it('handles multi-part public suffixes and third-party detection accurately', () => {
    expect(getRegistrableSite('news.bbc.co.uk')).toBe('bbc.co.uk');
    expect(getRegistrableSite('sub.example.com')).toBe('example.com');
    expect(isThirdPartyRequest('cdn.bbc.co.uk', 'www.bbc.co.uk')).toBe(false);
    expect(isThirdPartyRequest('static.doubleclick.net', 'www.bbc.co.uk')).toBe(true);
  });

  it('matches subdomains in tracker catalog and rejects non-trackers', () => {
    expect(lookupTrackerDomain('stats.g.doubleclick.net')?.category).toBe('advertising');
    expect(lookupTrackerDomain('www.google-analytics.com')?.owner).toBe('Google');
    expect(lookupTrackerDomain('static.hotjar.com')?.category).toBe('session_replay');
    expect(lookupTrackerDomain('cdn.fpjs.io')?.category).toBe('fingerprinting');
    expect(lookupTrackerDomain('alb.reddit.com')?.category).toBe('social');
    expect(lookupTrackerDomain('www.redditstatic.com')).toBeNull();
    expect(lookupTrackerDomain('wikipedia.org')).toBeNull();
  });

  it('extracts sorted deduplicated tracking query parameters from URLs', () => {
    expect(
      detectTrackingParams(
        'https://example.com/article?id=42&utm_source=x&FBCLID=abc&utm_source=dup&gclid=1',
      ),
    ).toEqual(['fbclid', 'gclid', 'utm_source']);
    expect(detectTrackingParams('https://example.com/clean?page=2')).toEqual([]);
    expect(detectTrackingParams('chrome://extensions')).toEqual([]);
  });

  it('classifies only third-party tracker requests relative to pageUrl', () => {
    expect(
      classifyTrackerRequest(
        'https://stats.g.doubleclick.net/r/collect',
        'https://news.example.com/story',
      ),
    ).toMatchObject({
      tracker: { domain: 'doubleclick.net', category: 'advertising' },
      pageHost: 'news.example.com',
    });

    // First-party request to same registrable site is ignored
    expect(
      classifyTrackerRequest(
        'https://connect.facebook.net/en_US/fbevents.js',
        'https://www.facebook.net/docs',
      ),
    ).toBeNull();

    expect(
      classifyTrackerRequest('https://cdn.example.com/app.js', 'https://example.com/'),
    ).toBeNull();
  });
});
