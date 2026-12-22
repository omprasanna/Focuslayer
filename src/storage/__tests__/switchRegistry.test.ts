import { describe, expect, it } from 'vitest';
import { PLATFORM_IDS, SwitchDefinitionSchema } from '../../types/index.ts';
import { createBuiltInProfiles } from '../defaults.ts';
import {
  GLOBAL_SWITCHES,
  PLATFORM_SWITCHES,
  SWITCH_BY_ID,
  SWITCH_REGISTRY,
  createAllOffPlatformRules,
  getSwitchByPlatformAndKey,
  isValidPlatformRuleKey,
  resolveRuleValue,
} from '../switchRegistry.ts';

describe('switchRegistry', () => {
  it('defines at least 100 granular switches (120 total)', () => {
    expect(SWITCH_REGISTRY.length).toBeGreaterThanOrEqual(100);
    expect(SWITCH_REGISTRY.length).toBe(120);
    expect(GLOBAL_SWITCHES.length).toBe(3);
  });

  it('covers all 7 supported platforms plus global modifiers', () => {
    const scopes = new Set(SWITCH_REGISTRY.map((entry) => entry.platform));
    expect(scopes.has('global')).toBe(true);
    for (const platform of PLATFORM_IDS) {
      expect(scopes.has(platform)).toBe(true);
      expect(PLATFORM_SWITCHES[platform].length).toBeGreaterThanOrEqual(13);
    }
  });

  it('validates every switch definition with unique IDs, CSS keys, and false defaults', () => {
    const seenIds = new Set<string>();
    const seenCssKeys = new Set<string>();

    for (const entry of SWITCH_REGISTRY) {
      const parsed = SwitchDefinitionSchema.safeParse(entry);
      expect(parsed.success).toBe(true);

      expect(seenIds.has(entry.id)).toBe(false);
      seenIds.add(entry.id);

      expect(seenCssKeys.has(entry.cssKey)).toBe(false);
      seenCssKeys.add(entry.cssKey);

      expect(entry.defaultEnabled).toBe(false);
      expect(entry.id).toBe(`${entry.platform}.${entry.ruleKey}`);
      expect(SWITCH_BY_ID.get(entry.id)).toBe(entry);
    }
  });

  it('maps every ruleKey in all built-in profiles to a registered switch', () => {
    const builtIns = createBuiltInProfiles('2026-12-20T00:00:00.000Z');

    for (const profile of Object.values(builtIns)) {
      for (const platform of PLATFORM_IDS) {
        for (const ruleKey of Object.keys(profile.rules[platform])) {
          expect(isValidPlatformRuleKey(platform, ruleKey)).toBe(true);
          expect(getSwitchByPlatformAndKey(platform, ruleKey)).toBeDefined();
        }
      }
    }
  });

  it('creates an all-off rules map and resolves missing keys safely to false', () => {
    const allOff = createAllOffPlatformRules();
    expect(resolveRuleValue(allOff, 'youtube', 'hide_shorts_home')).toBe(false);
    expect(resolveRuleValue(allOff, 'youtube', 'nonexistent_rule')).toBe(false);
    expect(isValidPlatformRuleKey('youtube', 'nonexistent_rule')).toBe(false);
  });
});
