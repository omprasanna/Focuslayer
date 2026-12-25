import type { TrackerCategory } from '../types/index.ts';

export interface TrackerCatalogEntry {
  domain: string;
  owner: string;
  category: TrackerCategory;
}

/**
 * Curated, 100% local-first catalog of common third-party advertising,
 * analytics, social pixel, session-replay, and fingerprinting domains.
 */
export const TRACKER_CATALOG: readonly TrackerCatalogEntry[] = [
  // Advertising
  { domain: 'doubleclick.net', owner: 'Google Ads', category: 'advertising' },
  { domain: 'googlesyndication.com', owner: 'Google AdSense', category: 'advertising' },
  { domain: 'googleadservices.com', owner: 'Google Ads', category: 'advertising' },
  { domain: 'google-analytics.com', owner: 'Google', category: 'analytics' },
  { domain: 'googletagmanager.com', owner: 'Google', category: 'analytics' },
  { domain: 'criteo.com', owner: 'Criteo', category: 'advertising' },
  { domain: 'criteo.net', owner: 'Criteo', category: 'advertising' },
  { domain: 'taboola.com', owner: 'Taboola', category: 'advertising' },
  { domain: 'outbrain.com', owner: 'Outbrain', category: 'advertising' },
  { domain: 'pubmatic.com', owner: 'PubMatic', category: 'advertising' },
  { domain: 'rubiconproject.com', owner: 'Magnite / Rubicon', category: 'advertising' },
  { domain: 'openx.net', owner: 'OpenX', category: 'advertising' },
  { domain: 'adnxs.com', owner: 'Xandr / AppNexus', category: 'advertising' },
  { domain: 'amazon-adsystem.com', owner: 'Amazon Ads', category: 'advertising' },
  { domain: 'adsrvr.org', owner: 'The Trade Desk', category: 'advertising' },
  { domain: 'adroll.com', owner: 'NextRoll / AdRoll', category: 'advertising' },
  { domain: 'quantserve.com', owner: 'Quantcast', category: 'advertising' },
  { domain: 'demdex.net', owner: 'Adobe Audience Manager', category: 'advertising' },
  { domain: 'bluekai.com', owner: 'Oracle BlueKai', category: 'advertising' },
  { domain: 'moatads.com', owner: 'Oracle Moat', category: 'advertising' },
  { domain: 'casalemedia.com', owner: 'Index Exchange', category: 'advertising' },
  { domain: 'smartadserver.com', owner: 'Equativ', category: 'advertising' },
  { domain: 'media.net', owner: 'Media.net', category: 'advertising' },
  { domain: 'bidswitch.net', owner: 'BidSwitch', category: 'advertising' },
  { domain: 'sharethrough.com', owner: 'Sharethrough', category: 'advertising' },
  { domain: 'triplelift.com', owner: 'TripleLift', category: 'advertising' },
  { domain: 'teads.tv', owner: 'Teads', category: 'advertising' },
  { domain: 'yieldmo.com', owner: 'Yieldmo', category: 'advertising' },
  { domain: 'contextweb.com', owner: 'PulsePoint', category: 'advertising' },
  { domain: 'rlcdn.com', owner: 'LiveRamp', category: 'advertising' },
  { domain: 'bat.bing.com', owner: 'Microsoft Ads UET', category: 'advertising' },

  // Analytics
  { domain: 'mixpanel.com', owner: 'Mixpanel', category: 'analytics' },
  { domain: 'amplitude.com', owner: 'Amplitude', category: 'analytics' },
  { domain: 'segment.io', owner: 'Twilio Segment', category: 'analytics' },
  { domain: 'segment.com', owner: 'Twilio Segment', category: 'analytics' },
  { domain: 'scorecardresearch.com', owner: 'Comscore', category: 'analytics' },
  { domain: 'chartbeat.com', owner: 'Chartbeat', category: 'analytics' },
  { domain: 'chartbeat.net', owner: 'Chartbeat', category: 'analytics' },
  { domain: 'nr-data.net', owner: 'New Relic', category: 'analytics' },
  { domain: 'newrelic.com', owner: 'New Relic', category: 'analytics' },
  { domain: 'omtrdc.net', owner: 'Adobe Analytics', category: 'analytics' },
  { domain: '2o7.net', owner: 'Adobe Analytics', category: 'analytics' },
  { domain: 'heapanalytics.com', owner: 'Heap', category: 'analytics' },
  { domain: 'pendo.io', owner: 'Pendo', category: 'analytics' },
  { domain: 'hs-analytics.net', owner: 'HubSpot', category: 'analytics' },
  { domain: 'hs-scripts.com', owner: 'HubSpot', category: 'analytics' },
  { domain: 'mktoresp.com', owner: 'Adobe Marketo', category: 'analytics' },
  { domain: 'branch.io', owner: 'Branch', category: 'analytics' },
  { domain: 'appsflyer.com', owner: 'AppsFlyer', category: 'analytics' },
  { domain: 'adjust.com', owner: 'Adjust', category: 'analytics' },
  { domain: 'kissmetrics.com', owner: 'Kissmetrics', category: 'analytics' },
  { domain: 'matomo.cloud', owner: 'Matomo', category: 'analytics' },
  { domain: 'parsely.com', owner: 'Parse.ly', category: 'analytics' },
  { domain: 'snowplowanalytics.com', owner: 'Snowplow', category: 'analytics' },

  // Social
  { domain: 'connect.facebook.net', owner: 'Meta Pixel', category: 'social' },
  { domain: 'analytics.tiktok.com', owner: 'TikTok Analytics', category: 'social' },
  { domain: 'ads-twitter.com', owner: 'X / Twitter Ads', category: 'social' },
  { domain: 'analytics.twitter.com', owner: 'X / Twitter', category: 'social' },
  { domain: 'snap.licdn.com', owner: 'LinkedIn Insight', category: 'social' },
  { domain: 'px.ads.linkedin.com', owner: 'LinkedIn Ads', category: 'social' },
  { domain: 'sc-static.net', owner: 'Snapchat Pixel', category: 'social' },
  { domain: 'tr.snapchat.com', owner: 'Snapchat Pixel', category: 'social' },
  { domain: 'ct.pinterest.com', owner: 'Pinterest Tag', category: 'social' },
  { domain: 'alb.reddit.com', owner: 'Reddit Pixel', category: 'social' },
  { domain: 'addthis.com', owner: 'AddThis', category: 'social' },
  { domain: 'sharethis.com', owner: 'ShareThis', category: 'social' },

  // Session Replay
  { domain: 'clarity.ms', owner: 'Microsoft Clarity', category: 'session_replay' },
  { domain: 'hotjar.com', owner: 'Hotjar', category: 'session_replay' },
  { domain: 'fullstory.com', owner: 'FullStory', category: 'session_replay' },
  { domain: 'mouseflow.com', owner: 'Mouseflow', category: 'session_replay' },
  { domain: 'crazyegg.com', owner: 'Crazy Egg', category: 'session_replay' },
  { domain: 'luckyorange.com', owner: 'Lucky Orange', category: 'session_replay' },
  { domain: 'smartlook.com', owner: 'Smartlook', category: 'session_replay' },
  { domain: 'logrocket.io', owner: 'LogRocket', category: 'session_replay' },
  { domain: 'inspectlet.com', owner: 'Inspectlet', category: 'session_replay' },
  { domain: 'contentsquare.net', owner: 'Contentsquare', category: 'session_replay' },

  // Fingerprinting & Cross-Site Identity
  { domain: 'fpjs.io', owner: 'FingerprintJS', category: 'fingerprinting' },
  { domain: 'fingerprint.com', owner: 'Fingerprint', category: 'fingerprinting' },
  { domain: 'online-metrix.net', owner: 'LexisNexis ThreatMetrix', category: 'fingerprinting' },
  { domain: 'iovation.com', owner: 'TransUnion iovation', category: 'fingerprinting' },
  { domain: 'tapad.com', owner: 'Tapad', category: 'fingerprinting' },
  { domain: 'liveramp.com', owner: 'LiveRamp', category: 'fingerprinting' },
  { domain: 'crwdcntrl.net', owner: 'Lotame', category: 'fingerprinting' },
  { domain: 'id5-sync.com', owner: 'ID5', category: 'fingerprinting' },
  { domain: 'uidapi.com', owner: 'UID2', category: 'fingerprinting' },
  { domain: 'agkn.com', owner: 'TransUnion / Neustar', category: 'fingerprinting' },
];

const TRACKER_MAP: ReadonlyMap<string, TrackerCatalogEntry> = new Map(
  TRACKER_CATALOG.map((entry) => [entry.domain, entry]),
);

export const TRACKER_DOMAINS: readonly string[] = TRACKER_CATALOG.map(
  (entry) => entry.domain,
);

export const TRACKING_QUERY_PARAMS: readonly string[] = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'gbraid',
  'wbraid',
  'dclid',
  'msclkid',
  'mc_eid',
  'igshid',
  'yclid',
  'ttclid',
  'twclid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'vero_id',
];

const TRACKING_PARAM_SET: ReadonlySet<string> = new Set(TRACKING_QUERY_PARAMS);

const TWO_PART_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  'co.uk',
  'org.uk',
  'gov.uk',
  'ac.uk',
  'com.au',
  'co.in',
  'co.jp',
  'com.br',
  'co.nz',
]);

/**
 * Returns the approximate registrable site (eTLD+1) for a hostname, handling
 * common two-part public suffixes such as `co.uk`, `com.au`, and `co.in`.
 */
export function getRegistrableSite(hostname: string): string {
  const bare = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!bare) return '';
  const parts = bare.split('.').filter((p) => p.length > 0);
  if (parts.length <= 2) return parts.join('.');
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (TWO_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

/**
 * Returns `true` when `requestHost` belongs to a different registrable site
 * than `pageHost`.
 */
export function isThirdPartyRequest(
  requestHost: string,
  pageHost: string,
): boolean {
  const reqSite = getRegistrableSite(requestHost);
  const pageSite = getRegistrableSite(pageHost);
  if (!reqSite || !pageSite) return false;
  return reqSite !== pageSite;
}

/**
 * Looks up a hostname (exact match or parent domain) in `TRACKER_CATALOG`.
 */
export function lookupTrackerDomain(
  hostname: string,
): TrackerCatalogEntry | null {
  const bare = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!bare) return null;
  const direct = TRACKER_MAP.get(bare);
  if (direct) return direct;

  const parts = bare.split('.');
  for (let i = 1; i < parts.length - 1; i += 1) {
    const suffix = parts.slice(i).join('.');
    const matched = TRACKER_MAP.get(suffix);
    if (matched) return matched;
  }
  return null;
}

/**
 * Extracts sorted, deduplicated known tracking query parameter names from an
 * `http:`/`https:` URL.
 */
export function detectTrackingParams(urlStr: string): string[] {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return [];
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return [];
  }

  const found = new Set<string>();
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (TRACKING_PARAM_SET.has(lower)) {
      found.add(lower);
    }
  }
  return [...found].sort();
}

export interface ClassifiedTrackerRequest {
  tracker: TrackerCatalogEntry;
  requestHost: string;
  pageHost: string | null;
}

/**
 * Classifies an `http:`/`https:` request against `TRACKER_CATALOG`. When a
 * valid `http(s)` `pageUrl` is supplied, only third-party requests relative to
 * `pageUrl` are reported as trackers.
 */
export function classifyTrackerRequest(
  requestUrl: string,
  pageUrl?: string,
): ClassifiedTrackerRequest | null {
  let parsedReq: URL;
  try {
    parsedReq = new URL(requestUrl);
  } catch {
    return null;
  }
  if (parsedReq.protocol !== 'http:' && parsedReq.protocol !== 'https:') {
    return null;
  }

  const requestHost = parsedReq.hostname
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '');
  if (!requestHost) return null;

  let pageHost: string | null = null;
  if (pageUrl) {
    try {
      const parsedPage = new URL(pageUrl);
      if (
        parsedPage.protocol === 'http:' ||
        parsedPage.protocol === 'https:'
      ) {
        const rawHost = parsedPage.hostname
          .trim()
          .toLowerCase()
          .replace(/\.+$/, '')
          .replace(/^www\./, '');
        if (rawHost) {
          pageHost = rawHost;
          if (!isThirdPartyRequest(requestHost, rawHost)) {
            return null;
          }
        }
      }
    } catch {
      pageHost = null;
    }
  }

  const tracker = lookupTrackerDomain(requestHost);
  if (!tracker) return null;

  return { tracker, requestHost, pageHost };
}
