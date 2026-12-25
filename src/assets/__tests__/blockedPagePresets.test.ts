import { describe, expect, it } from 'vitest';
import { BLOCKED_PAGE_PRESET_IDS } from '../../types/index.ts';
import {
  BLOCKED_PAGE_PRESETS,
  getBlockedPagePreset,
  pickRandomPresetId,
} from '../blockedPagePresets.ts';

describe('blockedPagePresets', () => {
  it('defines metadata for all 6 built-in preset IDs', () => {
    expect(BLOCKED_PAGE_PRESETS).toHaveLength(6);
    const ids = BLOCKED_PAGE_PRESETS.map((p) => p.id);
    for (const id of BLOCKED_PAGE_PRESET_IDS) {
      expect(ids).toContain(id);
      const preset = getBlockedPagePreset(id);
      expect(preset.title.length).toBeGreaterThan(0);
      expect(preset.caption.length).toBeGreaterThan(0);
      expect(preset.accentHex).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('picks deterministic seeded and valid random preset IDs', () => {
    expect(pickRandomPresetId(0)).toBe(BLOCKED_PAGE_PRESET_IDS[0]);
    expect(pickRandomPresetId(2)).toBe(BLOCKED_PAGE_PRESET_IDS[2]);
    expect(pickRandomPresetId(6)).toBe(BLOCKED_PAGE_PRESET_IDS[0]);
    expect(BLOCKED_PAGE_PRESET_IDS).toContain(pickRandomPresetId());
  });
});
