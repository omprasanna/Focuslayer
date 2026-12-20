import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Clock,
  MessageSquare,
  PenSquare,
  Search,
  Shield,
  Timer,
} from 'lucide-react';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import type {
  DailySiteLimit,
  PlatformId,
  QuickIntent,
  QuickIntentAction,
} from '../../types/index.ts';
import { PLATFORM_INTENT_ROUTES } from './intentRoutes.ts';
import {
  INTENTIONALITY_HOST_NAME,
  mountShadowReactUi,
  type MountedShadowUi,
} from './shadowMount.ts';

export interface IntentionalityOverlayProps {
  platform: PlatformId;
  hostname?: string;
  delaySeconds: number;
  initialBreakSeconds?: number;
  quickIntents?: readonly QuickIntent[];
  dailyLimit?: DailySiteLimit;
  onSelectIntent: (
    action: QuickIntentAction,
    meta?: { query?: string; durationMinutes?: number; targetUrl?: string },
  ) => void;
  onContinueAnyway: () => void;
  onLeaveSite: () => void;
  onBreakExpired?: () => void;
}

const DEFAULT_QUICK_INTENTS: readonly QuickIntent[] = [
  { id: 'search', label: 'Search', targetAction: 'SEARCH' },
  { id: 'dms', label: 'Check DMs', targetAction: 'DMS' },
  { id: 'create', label: 'Creator Post', targetAction: 'CREATE' },
  {
    id: 'break-10',
    label: '10-min break',
    targetAction: 'TIMED_BREAK',
    durationMinutes: 10,
  },
];

function openDialogSafely(dialog: HTMLDialogElement | null): void {
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) {
      try {
        dialog.showModal();
        return;
      } catch {
        // Fallback when dialog cannot be shown modally (e.g. detached).
      }
    }
  }
  dialog.open = true;
}

function closeDialogSafely(dialog: HTMLDialogElement | null): void {
  if (!dialog) return;
  if (typeof dialog.close === 'function' && dialog.open) {
    try {
      dialog.close();
      return;
    } catch {
      // Fallback
    }
  }
  dialog.open = false;
}

function formatSecondsMmSs(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getIntentIcon(action: QuickIntentAction) {
  switch (action) {
    case 'SEARCH':
      return <Search className="h-4 w-4 text-emerald-400" aria-hidden="true" />;
    case 'DMS':
      return (
        <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
      );
    case 'CREATE':
      return (
        <PenSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
      );
    case 'TIMED_BREAK':
      return <Timer className="h-4 w-4 text-amber-400" aria-hidden="true" />;
  }
}

function getIntentSublabel(
  action: QuickIntentAction,
  durationMinutes?: number,
): string {
  switch (action) {
    case 'SEARCH':
      return 'Skip the feed';
    case 'DMS':
      return 'Direct inbox';
    case 'CREATE':
      return 'Upload or compose';
    case 'TIMED_BREAK':
      return `${durationMinutes ?? 10} min timer`;
  }
}

export function IntentionalityOverlay({
  platform,
  hostname,
  delaySeconds,
  initialBreakSeconds,
  quickIntents,
  dailyLimit,
  onSelectIntent,
  onContinueAnyway,
  onLeaveSite,
  onBreakExpired,
}: IntentionalityOverlayProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const breakExpiredFiredRef = useRef(false);
  const hasInitialBreak =
    typeof initialBreakSeconds === 'number' && initialBreakSeconds > 0;
  const [remainingPause, setRemainingPause] = useState(() =>
    hasInitialBreak ? 0 : Math.max(0, Math.floor(delaySeconds)),
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [breakRemainingSec, setBreakRemainingSec] = useState<number | null>(
    () => (hasInitialBreak ? Math.ceil(initialBreakSeconds) : null),
  );
  const [dismissed, setDismissed] = useState(() => hasInitialBreak);

  const routes = PLATFORM_INTENT_ROUTES[platform];
  const intents =
    quickIntents && quickIntents.length > 0
      ? quickIntents
      : DEFAULT_QUICK_INTENTS;
  const displayHost = hostname ?? routes.displayName;
  const isLocked = remainingPause > 0;
  const isPauseRunning = remainingPause > 0 && !dismissed;
  const isBreakRunning = breakRemainingSec !== null && breakRemainingSec > 0;

  // Open modal dialog on mount while prompt is active
  useEffect(() => {
    if (dismissed || breakRemainingSec !== null) {
      closeDialogSafely(dialogRef.current);
      return;
    }
    openDialogSafely(dialogRef.current);
  }, [dismissed, breakRemainingSec]);

  // Countdown pause timer (stable interval keyed on boolean)
  useEffect(() => {
    if (!isPauseRunning) return;
    const id = setInterval(() => {
      setRemainingPause((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [isPauseRunning]);

  // Session break countdown timer pill (pure state updater, no side effects)
  useEffect(() => {
    if (!isBreakRunning) return;
    const id = setInterval(() => {
      setBreakRemainingSec((prev) => {
        if (prev === null) return null;
        return prev <= 1 ? 0 : prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [isBreakRunning]);

  // Fire expiration callback safely outside the state updater
  useEffect(() => {
    if (breakRemainingSec === 0 && !breakExpiredFiredRef.current) {
      breakExpiredFiredRef.current = true;
      onBreakExpired?.();
    }
  }, [breakRemainingSec, onBreakExpired]);

  const handleIntentClick = (intent: QuickIntent) => {
    if (isLocked) return;
    if (intent.targetAction === 'SEARCH') {
      const trimmed = searchQuery.trim();
      if (trimmed.length > 0) {
        setDismissed(true);
        onSelectIntent('SEARCH', {
          query: trimmed,
          targetUrl: routes.searchUrl(trimmed),
        });
      } else {
        searchInputRef.current?.focus();
      }
      return;
    }
    if (intent.targetAction === 'DMS') {
      setDismissed(true);
      onSelectIntent('DMS', { targetUrl: routes.dmsUrl });
      return;
    }
    if (intent.targetAction === 'CREATE') {
      setDismissed(true);
      onSelectIntent('CREATE', { targetUrl: routes.createUrl });
      return;
    }
    const mins = intent.durationMinutes ?? 10;
    breakExpiredFiredRef.current = false;
    setBreakRemainingSec(mins * 60);
    setDismissed(true);
    onSelectIntent('TIMED_BREAK', { durationMinutes: mins });
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    setDismissed(true);
    onSelectIntent('SEARCH', {
      query: searchQuery,
      targetUrl: routes.searchUrl(searchQuery),
    });
  };

  const handleContinue = () => {
    if (isLocked) return;
    setDismissed(true);
    onContinueAnyway();
  };

  const handleLeave = () => {
    setDismissed(true);
    onLeaveSite();
  };

  // Floating bottom-right break timer pill when user selected a timed break
  if (breakRemainingSec !== null && breakRemainingSec > 0) {
    return (
      <div
        data-fl-break-pill="true"
        className="pointer-events-auto fixed right-5 bottom-5 flex items-center gap-2 rounded-full border border-zinc-800 bg-[#111113] px-3.5 py-2 text-xs font-medium text-zinc-100 shadow-2xl"
      >
        <span className="h-2 w-2 rounded-full bg-emerald-400" />
        <span className="text-zinc-400">Break</span>
        <span className="tabular-nums text-emerald-400">
          {formatSecondsMmSs(breakRemainingSec)}
        </span>
      </div>
    );
  }

  if (dismissed) {
    return null;
  }

  const usedMinutes = dailyLimit
    ? Math.floor(dailyLimit.usedSecondsToday / 60)
    : null;
  const limitMinutes = dailyLimit?.enabled ? dailyLimit.dailyLimitMinutes : null;

  return (
    <dialog
      ref={dialogRef}
      data-fl-intentionality-dialog="true"
      aria-labelledby="fl-intent-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!isLocked) handleLeave();
      }}
      className="pointer-events-auto fixed inset-0 z-[2147483647] flex h-screen w-screen items-center justify-center bg-[#09090b]/95 p-4 text-zinc-100 backdrop-blur-md"
    >
      <div className="w-full max-w-[460px] rounded-2xl border border-[#27272a] bg-[#111113] p-6 shadow-2xl">
        {/* Header badge */}
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-400">
            <Shield className="h-3.5 w-3.5" aria-hidden="true" />
            <span>FocusLayer · {displayHost}</span>
          </div>
          {isLocked ? (
            <div
              data-fl-pause-countdown="true"
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-[#18181b] px-2.5 py-1 text-xs text-zinc-300 tabular-nums"
            >
              <Clock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              <span>Pause · {remainingPause}s</span>
            </div>
          ) : (
            <span className="text-xs font-medium text-emerald-400">Ready</span>
          )}
        </div>

        {/* Title */}
        <h1
          id="fl-intent-title"
          className="text-xl font-semibold tracking-tight text-zinc-50"
        >
          Why are you opening {routes.displayName}?
        </h1>
        <p className="mt-1.5 text-sm text-zinc-400">
          {isLocked
            ? `Take a breath. Choose your intent in ${remainingPause}s.`
            : 'Pick a direct destination to skip the algorithmic feed.'}
        </p>

        {/* Inline search bar */}
        <form onSubmit={handleSearchSubmit} className="mt-4">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-3 h-4 w-4 text-zinc-500"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              disabled={isLocked}
              placeholder={`Search ${routes.displayName} directly…`}
              aria-label={`Search ${routes.displayName} directly`}
              className="w-full rounded-xl border border-[#27272a] bg-[#18181b] py-2.5 pr-20 pl-9 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isLocked}
              className="absolute right-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-400 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Go
            </button>
          </div>
        </form>

        {/* Quick intent tiles */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          {intents.map((intent) => (
            <button
              key={intent.id}
              type="button"
              disabled={isLocked}
              data-fl-intent-action={intent.targetAction}
              onClick={() => handleIntentClick(intent)}
              className="flex flex-col items-start gap-1 rounded-xl border border-[#27272a] bg-[#18181b] p-3.5 text-left transition-colors hover:border-emerald-500/50 hover:bg-zinc-800/80 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div className="flex w-full items-center justify-between">
                {getIntentIcon(intent.targetAction)}
              </div>
              <span className="mt-1 text-sm font-medium text-zinc-100">
                {intent.label}
              </span>
              <span className="text-xs text-zinc-500">
                {getIntentSublabel(intent.targetAction, intent.durationMinutes)}
              </span>
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="mt-5 flex items-center justify-between border-t border-[#27272a] pt-4 text-xs">
          <div className="text-zinc-500 tabular-nums">
            {limitMinutes !== null && usedMinutes !== null
              ? `Today: ${usedMinutes}m / ${limitMinutes}m`
              : 'Intentional session'}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleLeave}
              className="inline-flex items-center gap-1 text-zinc-400 transition-colors hover:text-zinc-200"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Leave site</span>
            </button>
            <button
              type="button"
              disabled={isLocked}
              data-fl-continue-anyway="true"
              onClick={handleContinue}
              className="font-medium text-zinc-300 underline decoration-zinc-600 underline-offset-2 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isLocked ? `Continue (${remainingPause}s)` : 'Continue anyway'}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

export interface MountIntentionalityOptions extends IntentionalityOverlayProps {
  doc?: Document;
  ctx?: ContentScriptContext;
}

export function mountIntentionalityOverlay(
  options: MountIntentionalityOptions,
): MountedShadowUi {
  const { doc, ctx, ...props } = options;
  return mountShadowReactUi({
    name: INTENTIONALITY_HOST_NAME,
    doc,
    ctx,
    element: <IntentionalityOverlay {...props} />,
  });
}
