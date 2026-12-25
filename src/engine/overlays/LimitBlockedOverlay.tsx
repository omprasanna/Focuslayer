import { useEffect, useRef, useState } from 'react';
import { Clock, Lock, Settings, ShieldAlert, X } from 'lucide-react';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { BlockedPageVisual } from '../../components/BlockedPageVisual.tsx';
import type {
  BlockedPageAppearance,
  PlatformId,
} from '../../types/index.ts';
import { PLATFORM_INTENT_ROUTES } from './intentRoutes.ts';
import {
  LIMIT_OVERLAY_HOST_NAME,
  mountShadowReactUi,
  type MountedShadowUi,
} from './shadowMount.ts';

export interface LimitBlockedOverlayProps {
  platform: PlatformId;
  hostname?: string;
  usedSecondsToday: number;
  dailyLimitMinutes: number;
  isFrictionLocked: boolean;
  blockedPageAppearance?: BlockedPageAppearance;
  onCloseTab: () => void;
  onOpenOptions: () => void;
}

function openDialogSafely(dialog: HTMLDialogElement | null): void {
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) {
      try {
        dialog.showModal();
        return;
      } catch {
        // Fallback when dialog cannot be opened modally.
      }
    }
  }
  dialog.open = true;
}

function computeMidnightCountdown(now: Date = new Date()): string {
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0,
  );
  const diffSec = Math.max(
    0,
    Math.floor((midnight.getTime() - now.getTime()) / 1000),
  );
  const hours = Math.floor(diffSec / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
}

export function LimitBlockedOverlay({
  platform,
  hostname,
  usedSecondsToday,
  dailyLimitMinutes,
  isFrictionLocked,
  blockedPageAppearance,
  onCloseTab,
  onOpenOptions,
}: LimitBlockedOverlayProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [countdown, setCountdown] = useState(() => computeMidnightCountdown());

  useEffect(() => {
    openDialogSafely(dialogRef.current);
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      setCountdown(computeMidnightCountdown());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const routes = PLATFORM_INTENT_ROUTES[platform];
  const displayHost = (hostname ?? routes.displayName).toUpperCase();
  const usedMinutes = Math.max(0, Math.floor(usedSecondsToday / 60));
  const safeLimit = Math.max(1, dailyLimitMinutes);
  const progressPct = Math.min(100, Math.round((usedMinutes / safeLimit) * 100));

  return (
    <dialog
      ref={dialogRef}
      data-fl-limit-dialog="true"
      aria-labelledby="fl-limit-title"
      onCancel={(e) => {
        // Daily limit blocker cannot be dismissed with Escape.
        e.preventDefault();
      }}
      className="pointer-events-auto fixed inset-0 z-[2147483647] flex h-screen w-screen items-center justify-center bg-[#09090b]/96 p-4 text-zinc-100 backdrop-blur-md"
    >
      <div className="w-full max-w-[440px] rounded-2xl border border-[#27272a] bg-[#111113] p-6 shadow-2xl">
        {/* Amber status pill */}
        <div className="mb-5 flex justify-center">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold tracking-wider text-amber-400">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>DAILY LIMIT REACHED · {displayHost}</span>
          </div>
        </div>

        {/* Optional Blocked-Page Visual */}
        {blockedPageAppearance &&
        blockedPageAppearance.showOnDailyLimit &&
        blockedPageAppearance.mode !== 'none' ? (
          <BlockedPageVisual appearance={blockedPageAppearance} compact />
        ) : null}

        {/* Large tabular readout */}
        <div className="text-center">
          <div
            data-fl-limit-usage="true"
            className="text-4xl font-semibold tracking-tight text-zinc-50 tabular-nums"
          >
            {usedMinutes}m{' '}
            <span className="text-2xl font-normal text-zinc-500">
              / {safeLimit}m
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuenow={Math.min(usedMinutes, safeLimit)}
            aria-valuemin={0}
            aria-valuemax={safeLimit}
            aria-label="Daily time budget used"
            className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#18181b]"
          >
            <div
              className="h-full rounded-full bg-amber-500 transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Headline */}
        <div className="mt-5 text-center">
          <h1
            id="fl-limit-title"
            className="text-lg font-semibold tracking-tight text-zinc-50"
          >
            You&apos;ve reached today&apos;s limit on {routes.displayName}
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Your budget resets automatically at midnight local time.
          </p>
        </div>

        {/* 2-col info box */}
        <div className="mt-5 grid grid-cols-2 gap-3 rounded-xl border border-[#27272a] bg-[#18181b] p-3.5">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-zinc-400">
              <Clock className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
              <span>Resets in (at 00:00)</span>
            </div>
            <div
              data-fl-reset-countdown="true"
              className="mt-1 text-sm font-semibold text-zinc-100 tabular-nums"
            >
              {countdown}
            </div>
          </div>
          <div className="border-l border-[#27272a] pl-3">
            <div className="text-xs text-zinc-400">Daily budget</div>
            <div className="mt-1 text-sm font-semibold text-zinc-100 tabular-nums">
              {safeLimit} min / day
            </div>
          </div>
        </div>

        {/* Stacked actions */}
        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            data-fl-limit-close="true"
            onClick={onCloseTab}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Close Tab / Leave Site</span>
          </button>

          <button
            type="button"
            data-fl-limit-options="true"
            onClick={onOpenOptions}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-zinc-800"
          >
            {isFrictionLocked ? (
              <Lock className="h-4 w-4 text-amber-400" aria-hidden="true" />
            ) : (
              <Settings className="h-4 w-4 text-zinc-400" aria-hidden="true" />
            )}
            <span>Manage Limit in Settings</span>
          </button>

          {isFrictionLocked ? (
            <p
              data-fl-friction-notice="true"
              className="text-center text-xs text-amber-400/90"
            >
              Protected by Friction Lock · Unlock in Settings to edit limits.
            </p>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}

export interface MountLimitOverlayOptions extends LimitBlockedOverlayProps {
  doc?: Document;
  ctx?: ContentScriptContext;
}

export interface MountedLimitOverlay extends MountedShadowUi {
  update: (props: LimitBlockedOverlayProps) => void;
}

export function mountLimitBlockedOverlay(
  options: MountLimitOverlayOptions,
): MountedLimitOverlay {
  const { doc, ctx, ...props } = options;
  const mounted = mountShadowReactUi({
    name: LIMIT_OVERLAY_HOST_NAME,
    doc,
    ctx,
    element: <LimitBlockedOverlay {...props} />,
  });
  return {
    ...mounted,
    update(nextProps: LimitBlockedOverlayProps) {
      mounted.update(<LimitBlockedOverlay {...nextProps} />);
    },
  };
}
