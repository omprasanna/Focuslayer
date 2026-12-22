import { describe, expect, it } from 'vitest';
import { ContextProfileSchema, PLATFORM_IDS } from '../../types/index.ts';
import {
  BUILT_IN_PROFILE_IDS,
  DEFAULT_FRICTION_COOLDOWN_SECONDS,
  applyPresetOverlay,
  createBuiltInProfiles,
  createDefaultGlobalSettings,
} from '../defaults.ts';
import { PLATFORM_SWITCHES } from '../switchRegistry.ts';

describe('defaults and built-in profiles', () => {
  const fixedTime = '2026-12-20T00:00:00.000Z';

  it('produces schema-valid built-in profiles with safe defaults active', () => {
    const profiles = createBuiltInProfiles(fixedTime);
    const settings = createDefaultGlobalSettings(fixedTime);

    expect(settings.activeProfileId).toBe(BUILT_IN_PROFILE_IDS.DEFAULT);
    expect(settings.activeMode).toBe('USER');
    expect(settings.intentionality.enabled).toBe(false);
    expect(settings.frictionLock.cooldownSeconds).toBe(0);
    expect(DEFAULT_FRICTION_COOLDOWN_SECONDS).toBe(60);

    for (const profile of Object.values(profiles)) {
      expect(ContextProfileSchema.safeParse(profile).success).toBe(true);
      expect(profile.isBuiltIn).toBe(true);
    }

    const defaultProfile = profiles[BUILT_IN_PROFILE_IDS.DEFAULT]!;
    expect(defaultProfile.visualModifiers).toEqual({
      stopAutoplay: false,
      blurThumbnails: false,
      grayscaleMode: false,
    });
    for (const platform of PLATFORM_IDS) {
      for (const value of Object.values(defaultProfile.rules[platform])) {
        expect(value).toBe(false);
      }
    }
  });

  it('enables strict focus rules across all 7 platforms in User Mode', () => {
    const profiles = createBuiltInProfiles(fixedTime);
    const userMode = profiles[BUILT_IN_PROFILE_IDS.USER_MODE]!;

    expect(userMode.baseMode).toBe('USER');
    expect(userMode.visualModifiers.stopAutoplay).toBe(true);
    for (const platform of PLATFORM_IDS) {
      expect(userMode.defaultRedirects[platform]).toBeTruthy();
      expect(userMode.rules[platform]['block_entire_site']).toBe(false);
      for (const def of PLATFORM_SWITCHES[platform]) {
        expect(userMode.rules[platform][def.ruleKey]).toBe(
          def.ruleKey !== 'block_entire_site',
        );
      }
    }
  });

  it('hides feeds/Shorts/Reels while preserving comments, DMs, and metrics in Creator Mode', () => {
    const profiles = createBuiltInProfiles(fixedTime);
    const creatorMode = profiles[BUILT_IN_PROFILE_IDS.CREATOR_MODE]!;

    expect(creatorMode.baseMode).toBe('CREATOR');
    expect(creatorMode.visualModifiers.stopAutoplay).toBe(true);

    // Consumption feeds & short-form hidden
    expect(creatorMode.rules.youtube['hide_shorts_home']).toBe(true);
    expect(creatorMode.rules.instagram['hide_reels_feed']).toBe(true);
    expect(creatorMode.rules.instagram['hide_explore_grid']).toBe(true);
    expect(creatorMode.rules.x['hide_for_you_tab']).toBe(true);
    expect(creatorMode.rules.linkedin['hide_news_feed']).toBe(true);
    expect(creatorMode.rules.tiktok['hide_for_you_feed']).toBe(true);

    // Creator surfaces & analytics preserved
    expect(creatorMode.rules.youtube['block_entire_site']).toBe(false);
    expect(creatorMode.rules.facebook['block_entire_site']).toBe(false);
    expect(creatorMode.rules.youtube['hide_comments']).toBe(false);
    expect(creatorMode.rules.youtube['hide_view_counts']).toBe(false);
    expect(creatorMode.rules.youtube['hide_subscriber_counts']).toBe(false);
    expect(creatorMode.rules.linkedin['hide_messaging_overlay']).toBe(false);
    expect(creatorMode.rules.instagram['hide_follower_counts']).toBe(false);
    expect(creatorMode.rules.tiktok['hide_like_counts']).toBe(false);
  });

  it('configures "Just the video" and "No numbers" quick presets accurately', () => {
    const profiles = createBuiltInProfiles(fixedTime);
    const justTheVideo = profiles[BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO]!;
    const noNumbers = profiles[BUILT_IN_PROFILE_IDS.NO_NUMBERS]!;

    expect(justTheVideo.name).toBe('Just the video');
    expect(justTheVideo.rules.youtube['hide_comments']).toBe(true);
    expect(justTheVideo.rules.youtube['hide_watch_sidebar']).toBe(true);
    expect(justTheVideo.rules.youtube['hide_end_screens']).toBe(true);
    expect(justTheVideo.rules.tiktok['stop_feed_autoplay_loop']).toBe(true);
    expect(justTheVideo.rules.youtube['hide_like_counts']).toBe(false);

    expect(noNumbers.name).toBe('No numbers');
    for (const platform of PLATFORM_IDS) {
      for (const def of PLATFORM_SWITCHES[platform]) {
        expect(noNumbers.rules[platform][def.ruleKey]).toBe(
          def.category === 'metrics',
        );
      }
    }
  });

  it('merges preset overlays without mutating base or overlay profiles', () => {
    const profiles = createBuiltInProfiles(fixedTime);
    const base = profiles[BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO]!;
    const overlay = profiles[BUILT_IN_PROFILE_IDS.NO_NUMBERS]!;

    const merged = applyPresetOverlay(base, overlay, fixedTime);

    expect(merged.rules.youtube['hide_comments']).toBe(true);
    expect(merged.rules.youtube['hide_like_counts']).toBe(true);
    expect(merged.rules.reddit['hide_upvotes']).toBe(true);
    expect(merged.visualModifiers.stopAutoplay).toBe(true);

    // Originals untouched
    expect(base.rules.youtube['hide_like_counts']).toBe(false);
    expect(overlay.rules.youtube['hide_comments']).toBe(false);
  });
});
