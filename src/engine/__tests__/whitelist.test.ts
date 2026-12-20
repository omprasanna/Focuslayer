// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.youtube.com/" }
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILT_IN_PROFILE_IDS,
  createDefaultStorageState,
} from '../../storage/defaults.ts';
import { STORAGE_KEYS, type EffectiveState, type WhitelistEntry } from '../../types/index.ts';
import {
  applyWhitelistToState,
  detectCurrentIdentifiers,
  normalizeWhitelistIdentifier,
  resolveExemptRules,
} from '../whitelist.ts';

function makeWhitelistEntry(
  overrides: Partial<WhitelistEntry> &
    Pick<WhitelistEntry, 'id' | 'platform' | 'identifier' | 'exemptRules'>,
): WhitelistEntry {
  return {
    label: overrides.identifier,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('whitelist', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/');
  });

  it('normalizes identifiers consistently', () => {
    expect(normalizeWhitelistIdentifier('  @Veritasium/ ')).toBe('@veritasium');
    expect(normalizeWhitelistIdentifier('/r/TypeScript/')).toBe('r/typescript');
  });

  it('detects YouTube channel handles and IDs from URL and watch-page DOM', () => {
    window.history.replaceState({}, '', '/watch?v=abc123');
    document.head.innerHTML = `<meta itemprop="channelId" content="UCHnyfMqiRRG1u-2MsSQLbXA">`;
    document.body.innerHTML = `
      <ytd-video-owner-renderer>
        <a href="/@veritasium">Veritasium</a>
      </ytd-video-owner-renderer>
    `;

    const ids = detectCurrentIdentifiers('youtube', document, window);
    expect(ids).toContain('@veritasium');
    expect(ids).toContain('channel/uchnyfmqirrg1u-2mssqlbxa');
  });

  it('detects Reddit subreddit from pathname and comment permalink shreddit-post', () => {
    window.history.replaceState({}, '', '/r/typescript/comments/xyz/hello');
    document.body.innerHTML = `
      <shreddit-post subreddit-prefixed-name="r/typescript" author="devuser"></shreddit-post>
    `;

    const ids = detectCurrentIdentifiers('reddit', document, window);
    expect(ids).toContain('r/typescript');
    expect(ids).toContain('u/devuser');
  });

  it('skips reserved paths on X and Instagram while detecting profile handles', () => {
    window.history.replaceState({}, '', '/home');
    expect(detectCurrentIdentifiers('x', document, window)).toEqual([]);

    window.history.replaceState({}, '', '/typescript');
    expect(detectCurrentIdentifiers('x', document, window)).toContain('@typescript');

    window.history.replaceState({}, '', '/reels/');
    expect(detectCurrentIdentifiers('instagram', document, window)).toEqual([]);

    window.history.replaceState({}, '', '/nasa/');
    expect(detectCurrentIdentifiers('instagram', document, window)).toContain('@nasa');
  });

  it('detects TikTok, Facebook, and LinkedIn identifiers', () => {
    window.history.replaceState({}, '', '/@creatorname/video/123');
    expect(detectCurrentIdentifiers('tiktok', document, window)).toContain('@creatorname');

    window.history.replaceState({}, '', '/groups/webdev/');
    expect(detectCurrentIdentifiers('facebook', document, window)).toContain('groups/webdev');

    window.history.replaceState({}, '', '/in/jane-doe/');
    expect(detectCurrentIdentifiers('linkedin', document, window)).toContain('in/jane-doe');
  });

  it('resolves exempt rules across handle format variants and applies non-mutating overrides', () => {
    const whitelist: WhitelistEntry[] = [
      makeWhitelistEntry({
        id: 'w1',
        platform: 'youtube',
        identifier: 'veritasium',
        exemptRules: ['hide_comments', 'blur_thumbnails'],
      }),
      makeWhitelistEntry({
        id: 'w2',
        platform: 'reddit',
        identifier: 'r/typescript',
        exemptRules: ['*'],
      }),
    ];

    const exempt = resolveExemptRules(whitelist, 'youtube', ['@veritasium']);
    expect([...exempt]).toEqual(['hide_comments', 'blur_thumbnails']);

    const defaults = createDefaultStorageState();
    const defaultProfile = defaults[STORAGE_KEYS.PROFILES][BUILT_IN_PROFILE_IDS.DEFAULT]!;
    const baseState: EffectiveState = {
      activeMode: 'USER',
      activeProfileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      effectiveProfileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      activeScheduleName: null,
      visualModifiers: {
        stopAutoplay: true,
        blurThumbnails: true,
        grayscaleMode: true,
      },
      defaultRedirects: { ...defaultProfile.defaultRedirects },
      rules: structuredClone(defaultProfile.rules),
      keywords: [],
      whitelist: [],
      zapped: [],
      limits: defaults[STORAGE_KEYS.LIMITS],
      intentionality: defaults[STORAGE_KEYS.SETTINGS].intentionality,
      isFrictionLocked: false,
      unlockedUntil: null,
    };
    baseState.rules.youtube['hide_comments'] = true;
    baseState.rules.youtube['hide_shorts'] = true;

    const updated = applyWhitelistToState(baseState, 'youtube', exempt);
    expect(updated).not.toBe(baseState);
    // Original state must not be mutated
    expect(baseState.visualModifiers.blurThumbnails).toBe(true);
    expect(baseState.rules.youtube['hide_comments']).toBe(true);

    // Exempt rules & visual modifiers disabled while other protections remain active
    expect(updated.visualModifiers.blurThumbnails).toBe(false);
    expect(updated.visualModifiers.stopAutoplay).toBe(true);
    expect(updated.visualModifiers.grayscaleMode).toBe(true);
    expect(updated.rules.youtube['hide_comments']).toBe(false);
    expect(updated.rules.youtube['hide_shorts']).toBe(true);

    // Wildcard exemption disables all platform rules & visual modifiers
    const redditExempt = resolveExemptRules(whitelist, 'reddit', ['typescript']);
    const redditUpdated = applyWhitelistToState(baseState, 'reddit', redditExempt);
    expect(redditUpdated.visualModifiers).toEqual({
      stopAutoplay: false,
      blurThumbnails: false,
      grayscaleMode: false,
    });
  });

  it('does not leak feed card authors into whitelist detection on home feeds', () => {
    // YouTube Home feed card with ytd-channel-name must NOT match
    window.history.replaceState({}, '', '/');
    document.body.innerHTML = `
      <ytd-rich-item-renderer>
        <ytd-channel-name><a href="/@veritasium">Veritasium</a></ytd-channel-name>
      </ytd-rich-item-renderer>
    `;
    expect(detectCurrentIdentifiers('youtube', document, window)).toEqual([]);

    // YouTube /watch ignores sidebar ytd-channel-name but detects ytd-video-owner-renderer
    window.history.replaceState({}, '', '/watch?v=1');
    document.body.innerHTML = `
      <ytd-video-owner-renderer><a href="/@owner">Owner</a></ytd-video-owner-renderer>
      <aside><ytd-channel-name><a href="/@sidebar">Sidebar</a></ytd-channel-name></aside>
    `;
    const watchIds = detectCurrentIdentifiers('youtube', document, window);
    expect(watchIds).toContain('@owner');
    expect(watchIds).not.toContain('@sidebar');

    // Reddit Home feed subreddit link must NOT match
    window.history.replaceState({}, '', '/');
    document.body.innerHTML = `<a data-testid="subreddit-name">r/typescript</a>`;
    expect(detectCurrentIdentifiers('reddit', document, window)).toEqual([]);

    // TikTok Home For You video author avatar must NOT match
    window.history.replaceState({}, '', '/');
    document.body.innerHTML = `<a data-e2e="video-author-avatar" href="/@creator">Avatar</a>`;
    expect(detectCurrentIdentifiers('tiktok', document, window)).toEqual([]);
  });
});
