import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, KeyRound, Lock, Settings, ShieldBan } from 'lucide-react';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { BlockedPageVisual } from '../../components/BlockedPageVisual.tsx';
import type {
  BlockedPageAppearance,
  EffectiveSiteAccessSummary,
  PlatformId,
} from '../../types/index.ts';
import { PLATFORM_INTENT_ROUTES } from './intentRoutes.ts';
import {
  SITE_BLOCKED_OVERLAY_HOST_NAME,
  mountShadowReactUi,
  type MountedShadowUi,
} from './shadowMount.ts';

export interface SiteBlockedOverlayProps {
  platform: PlatformId;
  hostname?: string;
  appearance: BlockedPageAppearance;
  isFrictionLocked: boolean;
  siteAccess?: EffectiveSiteAccessSummary;
  onUnlockSite?: (
    password: string,
    durationMinutes: number,
  ) => Promise<{ ok: boolean; message?: string }>;
  onLeaveSite: () => void;
  onOpenOptions: () => void;
}

function openDialogSafely(dialog: HTMLDialogElement | null): void {
  if (!dialog) return;
  if (typeof dialog.showModal === 'function' && !dialog.open) {
    try {
      dialog.showModal();
      return;
    } catch {
      // Fallback when showModal is unsupported or blocked.
    }
  }
  dialog.open = true;
}

export function SiteBlockedOverlay({
  platform,
  hostname,
  appearance,
  isFrictionLocked,
  siteAccess,
  onUnlockSite,
  onLeaveSite,
  onOpenOptions,
}: SiteBlockedOverlayProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [durationMinutes, setDurationMinutes] = useState<number>(
    siteAccess?.defaultUnlockMinutes ?? 15,
  );
  const [password, setPassword] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    if (siteAccess?.defaultUnlockMinutes) {
      setDurationMinutes(siteAccess.defaultUnlockMinutes);
    }
  }, [siteAccess?.defaultUnlockMinutes]);

  const handleUnlockSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onUnlockSite) return;
    setUnlockError(null);
    if (!password.trim()) {
      setUnlockError('Enter your password or PIN.');
      return;
    }
    setUnlocking(true);
    try {
      const result = await onUnlockSite(password, durationMinutes);
      if (!result.ok) {
        setUnlockError(result.message ?? 'Incorrect password.');
      } else {
        setPassword('');
      }
    } finally {
      setUnlocking(false);
    }
  };

  useEffect(() => {
    openDialogSafely(dialogRef.current);
  }, []);

  const routes = PLATFORM_INTENT_ROUTES[platform];
  const displayHost = hostname ?? routes.displayName;
  const headline =
    appearance.customHeadline.trim() || `${routes.displayName} is Blocked`;
  const message =
    appearance.customMessage.trim() ||
    'Full-site blocking is active for this platform. Head back to stay focused.';

  return (
    <dialog
      ref={dialogRef}
      data-fl-site-blocked-dialog="true"
      aria-labelledby="fl-site-blocked-title"
      onCancel={(e) => {
        e.preventDefault();
      }}
      className="pointer-events-auto fixed inset-0 z-[2147483647] flex h-screen w-screen items-center justify-center bg-[#09090b] p-4 text-zinc-100"
    >
      <div className="w-full max-w-[440px] rounded-2xl border border-[#27272a] bg-[#111113] p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
            <ShieldBan className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1
              id="fl-site-blocked-title"
              className="truncate text-lg font-semibold tracking-tight text-zinc-50"
            >
              {headline}
            </h1>
            <p className="truncate font-mono text-xs text-zinc-400">
              {displayHost}
            </p>
          </div>
        </div>

        <BlockedPageVisual appearance={appearance} showCustomCaption={false} />

        <p className="mb-4 text-sm text-zinc-400">{message}</p>

        {siteAccess?.enabled && siteAccess.hasPassword && onUnlockSite ? (
          <form
            onSubmit={(e) => void handleUnlockSubmit(e)}
            data-fl-site-unlock-form="true"
            className="mb-4 rounded-xl border border-[#27272a] bg-[#18181b] p-3.5"
          >
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <KeyRound className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>Temporarily Unlock This Site</span>
            </div>
            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {siteAccess.allowedDurations.map((mins) => {
                const selected = durationMinutes === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setDurationMinutes(mins)}
                    className={`cursor-pointer rounded border px-2 py-1 font-mono text-[11px] font-medium ${
                      selected
                        ? 'border-white bg-white text-zinc-950'
                        : 'border-[#27272a] bg-[#111113] text-zinc-400'
                    }`}
                  >
                    {mins}m
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="password"
                name="siteUnlockPassword"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password or PIN"
                aria-label="Password or PIN to unlock website"
                className="h-8 min-w-0 flex-1 rounded-lg border border-[#27272a] bg-[#111113] px-2.5 text-xs text-zinc-100"
              />
              <button
                type="submit"
                disabled={unlocking}
                className="h-8 shrink-0 cursor-pointer rounded-lg bg-amber-500 px-3 text-xs font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {unlocking ? 'Checking…' : 'Unlock Site'}
              </button>
            </div>
            {unlockError ? (
              <p role="alert" className="mt-2 text-xs text-rose-400">
                {unlockError}
              </p>
            ) : null}
          </form>
        ) : null}

        {isFrictionLocked ? (
          <div
            data-fl-friction-notice="true"
            className="mb-4 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
          >
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Friction Lock is active. Unlock in Settings to edit rules.</span>
          </div>
        ) : null}

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            data-fl-site-blocked-leave="true"
            onClick={onLeaveSite}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Go Back / Leave Site</span>
          </button>

          <button
            type="button"
            data-fl-site-blocked-options="true"
            onClick={onOpenOptions}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-zinc-800"
          >
            <Settings className="h-4 w-4 text-zinc-400" aria-hidden="true" />
            <span>Manage in Settings</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}

export interface MountSiteBlockedOverlayOptions
  extends SiteBlockedOverlayProps {
  doc?: Document;
  ctx?: ContentScriptContext;
}

export interface MountedSiteBlockedOverlay extends MountedShadowUi {
  update: (props: SiteBlockedOverlayProps) => void;
}

export function mountSiteBlockedOverlay(
  options: MountSiteBlockedOverlayOptions,
): MountedSiteBlockedOverlay {
  const { doc, ctx, ...props } = options;
  const mounted = mountShadowReactUi({
    name: SITE_BLOCKED_OVERLAY_HOST_NAME,
    doc,
    ctx,
    element: <SiteBlockedOverlay {...props} />,
  });
  return {
    ...mounted,
    update(nextProps: SiteBlockedOverlayProps) {
      mounted.update(<SiteBlockedOverlay {...nextProps} />);
    },
  };
}
