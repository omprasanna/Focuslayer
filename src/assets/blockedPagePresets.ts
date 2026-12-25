import {
  BLOCKED_PAGE_PRESET_IDS,
  type BlockedPagePresetId,
} from '../types/index.ts';

export interface BlockedPagePreset {
  id: BlockedPagePresetId;
  title: string;
  tagline: string;
  caption: string;
  accentHex: string;
  bgFrom: string;
  bgTo: string;
}

export const BLOCKED_PAGE_PRESETS: readonly BlockedPagePreset[] = [
  {
    id: 'cat-guard',
    title: 'Strict Focus Cat',
    tagline: 'Bouncer on duty',
    caption: 'Nice try. Back to work, human.',
    accentHex: '#f59e0b',
    bgFrom: '#1f1b24',
    bgTo: '#2c2235',
  },
  {
    id: 'rabbit-hole',
    title: 'Avoid the Rabbit Hole',
    tagline: 'Time-warp warning',
    caption: 'That "quick 2-minute check" was going to cost 45 minutes.',
    accentHex: '#a78bfa',
    bgFrom: '#18182b',
    bgTo: '#272042',
  },
  {
    id: 'touch-grass',
    title: 'Go Touch Grass',
    tagline: 'Step away',
    caption: "The algorithm can wait. Your goals can't.",
    accentHex: '#34d399',
    bgFrom: '#12221c',
    bgTo: '#1b3529',
  },
  {
    id: 'dog-bonk',
    title: 'Distraction Police',
    tagline: 'Caught scrolling',
    caption: 'Caught scrolling in 4K. Move along.',
    accentHex: '#fb7185',
    bgFrom: '#23161b',
    bgTo: '#361f26',
  },
  {
    id: 'zen-mountain',
    title: 'Deep Focus Mode',
    tagline: 'Quiet the noise',
    caption: 'Quiet the noise. Finish what matters.',
    accentHex: '#38bdf8',
    bgFrom: '#121d26',
    bgTo: '#1a2f40',
  },
  {
    id: 'coffee-break',
    title: 'Stay Locked In',
    tagline: 'One task at a time',
    caption: 'One focused hour beats five distracted ones.',
    accentHex: '#fbbf24',
    bgFrom: '#211b14',
    bgTo: '#33271a',
  },
];

const PRESET_BY_ID = new Map<BlockedPagePresetId, BlockedPagePreset>(
  BLOCKED_PAGE_PRESETS.map((preset) => [preset.id, preset]),
);

export function getBlockedPagePreset(id: BlockedPagePresetId): BlockedPagePreset {
  return PRESET_BY_ID.get(id) ?? BLOCKED_PAGE_PRESETS[0]!;
}

export function pickRandomPresetId(seed?: number): BlockedPagePresetId {
  const count = BLOCKED_PAGE_PRESET_IDS.length;
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    const idx = Math.abs(Math.floor(seed)) % count;
    return BLOCKED_PAGE_PRESET_IDS[idx]!;
  }
  const idx = Math.floor(Math.random() * count);
  return BLOCKED_PAGE_PRESET_IDS[idx]!;
}
