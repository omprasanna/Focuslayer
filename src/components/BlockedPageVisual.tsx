import { useEffect, useMemo, useState } from 'react';
import {
  getBlockedPagePreset,
  pickRandomPresetId,
  type BlockedPagePreset,
} from '../assets/blockedPagePresets.ts';
import type {
  BlockedPageAppearance,
  BlockedPagePresetId,
} from '../types/index.ts';

export interface PresetArtworkSvgProps {
  presetId: BlockedPagePresetId;
  className?: string;
}

/**
 * Pure inline SVG artwork for built-in blocked-page presets. Zero network
 * requests and immune to host-page `img-src` CSP inside Shadow DOM.
 */
export function PresetArtworkSvg({
  presetId,
  className = 'h-full w-full',
}: PresetArtworkSvgProps) {
  const preset = getBlockedPagePreset(presetId);

  return (
    <svg
      viewBox="0 0 320 150"
      role="img"
      aria-label={preset.title}
      className={className}
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="320" height="150" rx="12" fill={preset.bgFrom} />
      <circle cx="272" cy="28" r="56" fill={preset.bgTo} opacity="0.9" />
      <circle cx="48" cy="134" r="48" fill={preset.accentHex} opacity="0.14" />

      {presetId === 'cat-guard' ? (
        <g transform="translate(110 22)">
          <polygon points="18,40 24,6 44,28" fill="#e4e4e7" />
          <polygon points="22,36 26,14 38,29" fill="#fda4af" opacity="0.6" />
          <polygon points="82,40 76,6 56,28" fill="#e4e4e7" />
          <polygon points="78,36 74,14 62,29" fill="#fda4af" opacity="0.6" />
          <rect x="16" y="28" width="68" height="58" rx="28" fill="#f4f4f5" />
          <rect x="28" y="47" width="16" height="6" rx="3" fill="#18181b" />
          <rect x="56" y="47" width="16" height="6" rx="3" fill="#18181b" />
          <polygon points="50,58 45,65 55,65" fill="#fb7185" />
          <path d="M40 70 Q50 76 60 70" stroke="#18181b" strokeWidth="2.5" fill="none" strokeLinecap="round" />
          <line x1="6" y1="62" x2="26" y2="60" stroke="#a1a1aa" strokeWidth="2" strokeLinecap="round" />
          <line x1="6" y1="69" x2="26" y2="67" stroke="#a1a1aa" strokeWidth="2" strokeLinecap="round" />
          <line x1="74" y1="60" x2="94" y2="62" stroke="#a1a1aa" strokeWidth="2" strokeLinecap="round" />
          <line x1="74" y1="67" x2="94" y2="69" stroke="#a1a1aa" strokeWidth="2" strokeLinecap="round" />
          <rect x="12" y="88" width="76" height="18" rx="9" fill={preset.accentHex} />
          <text x="50" y="100" textAnchor="middle" fill="#18181b" fontSize="9" fontWeight="700" fontFamily="ui-sans-serif, system-ui, sans-serif">
            NO SCROLL
          </text>
        </g>
      ) : null}

      {presetId === 'rabbit-hole' ? (
        <g transform="translate(88 18)">
          <ellipse cx="72" cy="88" rx="64" ry="22" fill="#09090b" stroke={preset.accentHex} strokeWidth="3" />
          <ellipse cx="72" cy="88" rx="44" ry="14" fill="#1e1b4b" />
          <ellipse cx="72" cy="88" rx="22" ry="7" fill="#09090b" />
          <circle cx="28" cy="34" r="14" fill="none" stroke={preset.accentHex} strokeWidth="2.5" opacity="0.85" />
          <path d="M28 26 V34 L34 38" stroke="#f4f4f5" strokeWidth="2" fill="none" strokeLinecap="round" />
          <rect x="86" y="18" width="44" height="16" rx="8" fill={preset.accentHex} />
          <text x="108" y="29" textAnchor="middle" fill="#18181b" fontSize="8.5" fontWeight="700" fontFamily="ui-sans-serif, system-ui, sans-serif">
            -45 MIN
          </text>
          <path d="M62 24 C66 44, 68 58, 72 78" stroke="#e4e4e7" strokeWidth="2.5" strokeDasharray="4 4" fill="none" />
          <polygon points="72,84 66,73 78,73" fill="#e4e4e7" />
        </g>
      ) : null}

      {presetId === 'touch-grass' ? (
        <g transform="translate(0 0)">
          <circle cx="238" cy="46" r="18" fill="#fbbf24" opacity="0.9" />
          <path d="M0 118 Q80 92 160 112 T320 108 L320 150 L0 150 Z" fill="#15803d" opacity="0.7" />
          <path d="M0 128 Q90 108 180 124 T320 120 L320 150 L0 150 Z" fill={preset.accentHex} opacity="0.55" />
          <g stroke="#dcfce7" strokeWidth="3" strokeLinecap="round" fill="none">
            <path d="M110 124 Q106 102 98 92" />
            <path d="M126 124 Q126 98 130 86" />
            <path d="M142 124 Q148 104 158 94" />
            <path d="M174 126 Q172 106 164 96" />
            <path d="M190 126 Q192 102 200 90" />
          </g>
        </g>
      ) : null}

      {presetId === 'dog-bonk' ? (
        <g transform="translate(98 20)">
          <rect x="26" y="42" width="72" height="58" rx="22" fill="#f59e0b" />
          <polygon points="28,50 18,22 44,44" fill="#d97706" />
          <polygon points="96,50 106,22 80,44" fill="#d97706" />
          <circle cx="48" cy="64" r="4.5" fill="#18181b" />
          <circle cx="76" cy="64" r="4.5" fill="#18181b" />
          <ellipse cx="62" cy="76" rx="7" ry="5" fill="#18181b" />
          <rect x="44" y="12" width="36" height="18" rx="4" fill="#1e293b" stroke={preset.accentHex} strokeWidth="2" />
          <text x="62" y="24" textAnchor="middle" fill={preset.accentHex} fontSize="8" fontWeight="700" fontFamily="ui-sans-serif, system-ui, sans-serif">
            STOP
          </text>
          <path d="M104 44 L126 22" stroke="#fb7185" strokeWidth="6" strokeLinecap="round" />
        </g>
      ) : null}

      {presetId === 'zen-mountain' ? (
        <g>
          <circle cx="160" cy="54" r="26" fill={preset.accentHex} opacity="0.22" />
          <circle cx="160" cy="54" r="14" fill="#e0f2fe" opacity="0.9" />
          <polygon points="24,136 112,56 196,136" fill="#334155" />
          <polygon points="112,56 132,78 112,72 96,78" fill="#e2e8f0" opacity="0.85" />
          <polygon points="130,136 218,46 300,136" fill="#1e293b" />
          <polygon points="218,46 242,72 218,64 198,74" fill="#bae6fd" opacity="0.85" />
          <rect x="0" y="128" width="320" height="22" fill="#0f172a" opacity="0.7" />
        </g>
      ) : null}

      {presetId === 'coffee-break' ? (
        <g transform="translate(106 24)">
          <path d="M36 24 C32 14, 42 12, 38 2" stroke="#fde68a" strokeWidth="2.5" fill="none" strokeLinecap="round" opacity="0.7" />
          <path d="M54 24 C50 14, 60 12, 56 2" stroke="#fde68a" strokeWidth="2.5" fill="none" strokeLinecap="round" opacity="0.7" />
          <path d="M72 24 C68 14, 78 12, 74 2" stroke="#fde68a" strokeWidth="2.5" fill="none" strokeLinecap="round" opacity="0.7" />
          <path d="M22 36 H86 V76 A24 24 0 0 1 62 100 H46 A24 24 0 0 1 22 76 Z" fill="#f4f4f5" />
          <path d="M86 48 H96 A14 14 0 0 1 96 76 H86" stroke="#f4f4f5" strokeWidth="7" fill="none" strokeLinecap="round" />
          <ellipse cx="54" cy="40" rx="28" ry="5" fill="#78350f" />
          <rect x="14" y="102" width="80" height="8" rx="4" fill={preset.accentHex} />
        </g>
      ) : null}
    </svg>
  );
}

export interface BlockedPageVisualProps {
  appearance: BlockedPageAppearance;
  compact?: boolean;
  seed?: number;
  showCustomCaption?: boolean;
}

/**
 * Reusable blocked-page visual card shared by `blocked.html`,
 * `LimitBlockedOverlay`, and `SiteBlockedOverlay`. Automatically falls back to
 * the selected inline SVG preset if a custom image fails to load or is blocked
 * by host CSP.
 */
export function BlockedPageVisual({
  appearance,
  compact = false,
  seed,
  showCustomCaption = true,
}: BlockedPageVisualProps) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [appearance.mode, appearance.customImageDataUrl, appearance.customImageUrl]);

  const resolvedPresetId = useMemo<BlockedPagePresetId>(() => {
    if (appearance.mode === 'random') {
      return pickRandomPresetId(seed);
    }
    return appearance.presetId;
  }, [appearance.mode, appearance.presetId, seed]);

  if (appearance.mode === 'none') {
    return null;
  }

  const preset: BlockedPagePreset = getBlockedPagePreset(resolvedPresetId);
  const customSrc =
    appearance.mode === 'custom_upload'
      ? appearance.customImageDataUrl
      : appearance.mode === 'custom_url'
        ? appearance.customImageUrl
        : null;

  const showCustomImage = Boolean(customSrc) && !imageFailed;
  const captionLabel = showCustomImage
    ? showCustomCaption
      ? appearance.customHeadline.trim() || 'Focus Reminder'
      : 'Focus Reminder'
    : preset.title;
  const captionText = showCustomCaption
    ? appearance.customMessage.trim() || preset.caption
    : showCustomImage
      ? ''
      : preset.caption;

  return (
    <figure
      data-fl-blocked-visual="true"
      data-fl-visual-mode={appearance.mode}
      className={`overflow-hidden rounded-xl border ${compact ? 'mb-4' : 'mb-5'}`}
      style={{
        backgroundColor: 'var(--fl-surface-elevated, #18181b)',
        borderColor: 'var(--fl-border, #27272a)',
      }}
    >
      <div className={compact ? 'aspect-[21/9] w-full overflow-hidden' : 'aspect-[16/8] w-full overflow-hidden'}>
        {showCustomImage ? (
          <img
            src={customSrc!}
            alt={appearance.customHeadline.trim() || preset.title}
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <PresetArtworkSvg
            presetId={resolvedPresetId}
            className="h-full w-full object-cover"
          />
        )}
      </div>
      <figcaption
        className="flex items-center justify-between gap-2 border-t px-3 py-2 text-xs"
        style={{
          borderColor: 'var(--fl-border, #27272a)',
          color: 'var(--fl-text-muted, #a1a1aa)',
        }}
      >
        <span className="truncate font-medium" style={{ color: 'var(--fl-text-secondary, #e4e4e7)' }}>
          {captionLabel}
        </span>
        {captionText ? (
          <span className="truncate text-[11px]">{captionText}</span>
        ) : null}
      </figcaption>
    </figure>
  );
}
