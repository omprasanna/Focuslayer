import { PLATFORM_IDS, type PlatformId } from '../types/index.ts';

// ---------------------------------------------------------------------------
// MV3 Alarm Names
// ---------------------------------------------------------------------------

export const ALARM_TIME_TRACKER = 'fl:alarm:time-tracker';
export const ALARM_SCHEDULE_BOUNDARY = 'fl:alarm:schedule-boundary';
export const ALARM_MIDNIGHT_MAINTENANCE = 'fl:alarm:midnight-maintenance';
export const ALARM_SITE_UNLOCK_EXPIRY = 'fl:alarm:site-unlock-expiry';
export const ALARM_POMODORO_PHASE_END = 'fl:alarm:pomodoro-phase-end';
export const ALARM_POMODORO_BADGE_TICK = 'fl:alarm:pomodoro-badge-tick';

// ---------------------------------------------------------------------------
// Internal Background Checkpoint Keys
// Deliberately NOT prefixed with `fl:` so background checkpoints never trigger
// content-script `storage.onChanged` reloads or appear in JSON exports.
// ---------------------------------------------------------------------------

export const BG_TRACKER_STATE_KEY = 'fl_bg:tracker';
export const BG_SCHEDULER_STATE_KEY = 'fl_bg:scheduler';
export const BG_FRICTION_STATE_KEY = 'fl_bg:friction';
export const BG_SITE_UNLOCKS_KEY = 'fl_bg:site_unlocks';
export const BG_POMODORO_STATE_KEY = 'fl_bg:pomodoro';

// ---------------------------------------------------------------------------
// Platform URL / Hostname Resolution
// ---------------------------------------------------------------------------

export const PLATFORM_HOSTNAMES: Readonly<
  Record<PlatformId, readonly string[]>
> = {
  youtube: ['youtube.com'],
  facebook: ['facebook.com'],
  instagram: ['instagram.com'],
  x: ['x.com', 'twitter.com'],
  reddit: ['reddit.com'],
  linkedin: ['linkedin.com'],
  tiktok: ['tiktok.com'],
};

export const PLATFORM_URL_PATTERNS: Readonly<
  Record<PlatformId, readonly string[]>
> = {
  youtube: ['*://*.youtube.com/*'],
  facebook: ['*://*.facebook.com/*'],
  instagram: ['*://*.instagram.com/*'],
  x: ['*://*.x.com/*', '*://*.twitter.com/*'],
  reddit: ['*://*.reddit.com/*'],
  linkedin: ['*://*.linkedin.com/*'],
  tiktok: ['*://*.tiktok.com/*'],
};

export function resolvePlatformFromUrl(
  rawUrl?: string | null,
): PlatformId | null {
  if (!rawUrl) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const hostname = parsed.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!hostname) return null;

  for (const platform of PLATFORM_IDS) {
    const hosts = PLATFORM_HOSTNAMES[platform];
    if (
      hosts.some(
        (host) => hostname === host || hostname.endsWith(`.${host}`),
      )
    ) {
      return platform;
    }
  }

  return null;
}
