import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, KeyRound, Lock, ShieldBan, Settings, X } from 'lucide-react';
import { browser } from 'wxt/browser';
import { BlockedPageVisual } from '../../src/components/BlockedPageVisual.tsx';
import { sendRequest } from '../../src/messaging/bus.ts';
import { createDefaultBlockedPageAppearance } from '../../src/storage/defaults.ts';
import { storageStore } from '../../src/storage/store.ts';
import type {
  BlockedPageAppearance,
  EffectiveSiteAccessSummary,
} from '../../src/types/index.ts';

interface BlockedPageInfo {
  domain: string;
  hasDomain: boolean;
  pathPrefix: string | null;
  label: string | null;
  reason: string;
  ruleId: string | null;
  scheduleName: string | null;
}

function readBlockedParams(): BlockedPageInfo {
  const params = new URLSearchParams(
    typeof window !== 'undefined' ? window.location.search : '',
  );
  const rawDomain = (params.get('domain') ?? '').trim();
  const rawPath = (params.get('path') ?? '').trim();
  const rawLabel = (params.get('label') ?? '').trim();
  const rawSchedule = (params.get('schedule') ?? '').trim();
  const reason = params.get('reason') ?? 'blocklist';
  return {
    domain:
      rawDomain ||
      (reason === 'whitelist_only'
        ? 'Unlisted website'
        : reason === 'adult_content'
          ? 'Restricted website'
          : 'This website'),
    hasDomain: rawDomain.length > 0,
    pathPrefix: rawPath || null,
    label: rawLabel || null,
    reason,
    ruleId: params.get('ruleId'),
    scheduleName: rawSchedule || null,
  };
}

export function BlockedApp() {
  const [info] = useState<BlockedPageInfo>(() => readBlockedParams());
  const [isFrictionLocked, setIsFrictionLocked] = useState(false);
  const [ruleLabel, setRuleLabel] = useState<string | null>(info.label);
  const [appearance, setAppearance] = useState<BlockedPageAppearance>(() =>
    createDefaultBlockedPageAppearance(),
  );
  const [siteAccess, setSiteAccess] =
    useState<EffectiveSiteAccessSummary | null>(null);
  const [unlockDuration, setUnlockDuration] = useState<number>(15);
  const [unlockDomainInput, setUnlockDomainInput] = useState(
    info.hasDomain ? info.domain : '',
  );
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const state = await storageStore.getEffectiveState();
        if (cancelled) return;
        setIsFrictionLocked(state.isFrictionLocked);
        setAppearance(
          state.blockedPageAppearance ?? createDefaultBlockedPageAppearance(),
        );
        if (state.siteAccess) {
          setSiteAccess(state.siteAccess);
          setUnlockDuration(state.siteAccess.defaultUnlockMinutes);
        }
        if (info.ruleId && state.blocklist) {
          const matched = state.blocklist.find((e) => e.id === info.ruleId);
          if (matched?.label) {
            setRuleLabel(matched.label);
          }
        }
      } catch {
        // Keep URL-parsed fallback metadata if storage is unavailable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [info.ruleId]);

  const handleCloseTab = async () => {
    try {
      const tab = await browser.tabs.getCurrent();
      if (typeof tab?.id === 'number') {
        await browser.tabs.remove(tab.id);
        return;
      }
    } catch {
      // Fallback to window.close() if tabs API is unavailable.
    }
    try {
      window.close();
    } catch {
      // Ignore if window cannot be closed programmatically.
    }
  };

  const handleGoBack = () => {
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    try {
      window.close();
    } catch {
      // Ignore if window cannot be closed programmatically.
    }
  };

  const handleManageBlocklist = async () => {
    const hash = info.reason === 'scheduled_block' ? 'schedules' : 'blocklist';
    try {
      const base = browser.runtime.getURL('/options.html');
      await browser.tabs.create({ url: `${base}#${hash}` });
    } catch {
      try {
        window.location.assign(`/options.html#${hash}`);
      } catch {
        // Ignore in non-browser environments.
      }
    }
  };

  const handleUnlockSite = async (e: FormEvent) => {
    e.preventDefault();
    setUnlockError(null);
    const targetDomain = info.hasDomain ? info.domain : unlockDomainInput.trim();
    if (!targetDomain) {
      setUnlockError('Enter the domain you want to unlock.');
      return;
    }
    if (!unlockPassword.trim()) {
      setUnlockError('Enter your password or PIN.');
      return;
    }
    setUnlocking(true);
    try {
      const res = await sendRequest('UNLOCK_SITE_TEMPORARILY', {
        domain: targetDomain,
        ...(info.pathPrefix ? { pathPrefix: info.pathPrefix } : {}),
        password: unlockPassword,
        durationMinutes: unlockDuration,
      });
      if (!res.ok) {
        setUnlockError(res.message);
        return;
      }
      window.location.replace(
        `https://${res.data.unlock.domain}${res.data.unlock.pathPrefix ?? ''}`,
      );
    } finally {
      setUnlocking(false);
    }
  };

  const isWhitelistOnly = info.reason === 'whitelist_only';
  const isScheduledBlock = info.reason === 'scheduled_block';
  const isAdultContent = info.reason === 'adult_content';
  const displayTarget = info.pathPrefix
    ? `${info.domain}${info.pathPrefix}`
    : info.domain;
  const subtitle = isAdultContent
    ? 'FocusLayer · Adult Content Blocker'
    : isScheduledBlock
      ? info.scheduleName
        ? `FocusLayer · Scheduled Block (${info.scheduleName})`
        : 'FocusLayer · Scheduled Block'
      : isWhitelistOnly
        ? info.scheduleName
          ? `FocusLayer · Whitelist-Only (${info.scheduleName})`
          : 'FocusLayer · Whitelist-Only Mode'
        : 'FocusLayer · Custom Blocklist';
  const defaultBlockedMessage = isAdultContent
    ? 'This website was blocked by FocusLayer Adult Content Blocking. Close the tab or head back to stay focused.'
    : isScheduledBlock
      ? `This website is blocked by your active Focus Schedule${
          info.scheduleName ? ` ("${info.scheduleName}")` : ''
        }. It will automatically unlock when the schedule ends.`
      : isWhitelistOnly
        ? `Whitelist-Only Browsing Mode is active${
            info.scheduleName ? ` under "${info.scheduleName}"` : ''
          }. Only websites in your Website Exceptions list are allowed right now.`
        : 'This website is on your FocusLayer Custom Blocklist. Close the tab or head back to stay focused.';

  return (
    <main
      className="flex min-h-screen items-center justify-center p-6"
      style={{
        backgroundColor: 'var(--fl-bg)',
        color: 'var(--fl-text)',
      }}
    >
      <section
        aria-labelledby="fl-blocked-heading"
        className="w-full max-w-md rounded-xl border p-6 shadow-sm"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="mb-4 flex items-center gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border"
            style={{
              backgroundColor: 'var(--fl-danger-subtle)',
              borderColor: 'var(--fl-danger-border)',
              color: 'var(--fl-danger)',
            }}
          >
            <ShieldBan className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1
              id="fl-blocked-heading"
              className="text-lg font-semibold tracking-tight"
            >
              {appearance.customHeadline.trim() || 'Website Blocked'}
            </h1>
            <p className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
              {subtitle}
            </p>
          </div>
        </div>

        {/* Blocked-Page Image / Artwork slot */}
        <div
          data-fl-blocked-media-slot="true"
          className="mb-4"
        >
          <BlockedPageVisual appearance={appearance} showCustomCaption={false} />
          <div
            className="rounded-lg border px-4 py-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span
              className="inline-block rounded border px-2 py-0.5 font-mono text-xs font-medium"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              {displayTarget}
            </span>
            {ruleLabel ? (
              <p
                className="mt-2 text-xs font-medium"
                style={{ color: 'var(--fl-text-secondary)' }}
              >
                Rule: {ruleLabel}
              </p>
            ) : null}
            <p className="mt-2 text-sm" style={{ color: 'var(--fl-text-muted)' }}>
              {appearance.customMessage.trim() || defaultBlockedMessage}
            </p>
          </div>
        </div>

        {siteAccess?.enabled && siteAccess.hasPassword ? (
          <form
            onSubmit={(e) => void handleUnlockSite(e)}
            data-fl-site-unlock-form="true"
            className="mb-4 rounded-lg border p-3.5"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold">
              <KeyRound className="h-3.5 w-3.5" style={{ color: 'var(--fl-accent)' }} aria-hidden="true" />
              <span>Temporarily Unlock This Site</span>
            </div>

            {!info.hasDomain ? (
              <div className="mb-2.5">
                <input
                  type="text"
                  name="siteUnlockDomain"
                  value={unlockDomainInput}
                  onChange={(e) => setUnlockDomainInput(e.target.value)}
                  placeholder="Domain to unlock (e.g. wikipedia.org)"
                  aria-label="Domain to unlock"
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                />
              </div>
            ) : null}

            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {siteAccess.allowedDurations.map((mins) => {
                const selected = unlockDuration === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setUnlockDuration(mins)}
                    className="h-7 cursor-pointer rounded border px-2 font-mono text-[11px] font-medium"
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--fl-segment-active-bg)',
                            borderColor: 'var(--fl-segment-active-bg)',
                            color: 'var(--fl-segment-active-text)',
                          }
                        : {
                            backgroundColor: 'var(--fl-surface)',
                            borderColor: 'var(--fl-border)',
                            color: 'var(--fl-text-muted)',
                          }
                    }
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
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                placeholder="Password or PIN"
                aria-label="Password or PIN to unlock website"
                className="h-8 min-w-0 flex-1 rounded-md border px-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
              <button
                type="submit"
                disabled={unlocking}
                className="h-8 shrink-0 cursor-pointer rounded-md px-3 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-accent)',
                  color: '#ffffff',
                }}
              >
                {unlocking ? 'Checking…' : 'Unlock Site'}
              </button>
            </div>

            {unlockError ? (
              <p
                role="alert"
                className="mt-2 text-xs"
                style={{ color: 'var(--fl-danger)' }}
              >
                {unlockError}
              </p>
            ) : null}
          </form>
        ) : null}

        {isFrictionLocked ? (
          <div
            className="mb-4 flex items-center gap-2 rounded-md border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--fl-warning-subtle)',
              borderColor: 'var(--fl-warning-border)',
              color: 'var(--fl-warning)',
            }}
          >
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Friction Lock is active. Unlock in Settings to edit rules.</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCloseTab()}
            className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-4 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--fl-segment-active-bg)',
              color: 'var(--fl-segment-active-text)',
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Close Tab
          </button>
          <button
            type="button"
            onClick={handleGoBack}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3.5 text-xs font-medium"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-secondary)',
            }}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Go Back
          </button>
          <button
            type="button"
            onClick={() => void handleManageBlocklist()}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3.5 text-xs font-medium"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-secondary)',
            }}
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            {isScheduledBlock ? 'Manage Schedules' : 'Manage Blocklist'}
          </button>
        </div>
      </section>
    </main>
  );
}

export default BlockedApp;
