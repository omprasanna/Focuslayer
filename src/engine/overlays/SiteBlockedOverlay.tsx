import { useEffect, useRef } from 'react';
import { ArrowLeft, Lock, Settings, ShieldBan } from 'lucide-react';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { BlockedPageVisual } from '../../components/BlockedPageVisual.tsx';
import type { BlockedPageAppearance, PlatformId } from '../../types/index.ts';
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
  onLeaveSite,
  onOpenOptions,
}: SiteBlockedOverlayProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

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

        <p className="mb-5 text-sm text-zinc-400">{message}</p>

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
