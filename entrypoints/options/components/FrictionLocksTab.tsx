import {
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LockOpen,
  ShieldCheck,
  Timer,
  Type,
} from 'lucide-react';
import { browser } from 'wxt/browser';
import { Switch } from '../../../src/components/Switch.tsx';
import type {
  GlobalSettings,
  IncognitoBlockingConfig,
  IncognitoBlockingMode,
  TamperLog,
  TamperProtectionConfig,
} from '../../../src/types/index.ts';
import { sha256Hex } from '../../../src/utils/crypto.ts';
import {
  generateUninstallLockPolicy,
  type PolicyTargetBrowser,
} from '../../../src/utils/tamperProtection.ts';

export interface FrictionLocksTabProps {
  settings: GlobalSettings;
  isFrictionLocked: boolean;
  incognitoBlocking: IncognitoBlockingConfig;
  incognitoAllowed: boolean;
  tamperProtection: TamperProtectionConfig;
  tamperLog: TamperLog;
  now: () => Date;
  onUpdateFrictionLock: (config: {
    pinHash?: string | null;
    cooldownSeconds?: number;
    phraseLockEnabled?: boolean;
  }) => Promise<boolean>;
  onUpdateIncognitoBlockingConfig: (
    patch: Partial<IncognitoBlockingConfig>,
  ) => Promise<boolean>;
  onUpdateTamperProtectionConfig: (
    patch: Partial<TamperProtectionConfig>,
  ) => Promise<boolean>;
  onClearTamperLog: () => Promise<boolean>;
  onOpenExtensionSettings: () => Promise<void>;
  onLockNow: () => Promise<boolean>;
  onOpenUnlockModal: (opts?: {
    actionLabel?: string;
    initialView?: 'default' | 'pin_recovery';
  }) => void;
}

const POLICY_TARGETS: ReadonlyArray<{ id: PolicyTargetBrowser; label: string }> = [
  { id: 'chrome_win', label: 'Chrome (Windows)' },
  { id: 'edge_win', label: 'Edge (Windows)' },
  { id: 'firefox', label: 'Firefox' },
  { id: 'chrome_mac', label: 'Chrome (macOS)' },
];

const INCOGNITO_MODES: ReadonlyArray<{
  id: IncognitoBlockingMode;
  label: string;
  description: string;
}> = [
  {
    id: 'enforce_rules',
    label: 'Enforce Rules in Incognito',
    description:
      'Keep private windows open, but enforce your blocklist, schedules, Whitelist-Only, adult, and threat rules inside them.',
  },
  {
    id: 'block_page',
    label: 'Show Blocked Page',
    description:
      'Redirect every Incognito/Private tab to the FocusLayer blocked screen.',
  },
  {
    id: 'close_windows',
    label: 'Auto-Close Windows',
    description:
      'Immediately close any Incognito/Private window or tab that opens.',
  },
];

const PREVIEW_SAMPLE_PHRASE = 'Kf9mXp2Q7vLw4nRt8bYs6cHj3dZg5eNa1uWc8pMk';

function formatRemainingMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function FrictionLocksTab({
  settings,
  isFrictionLocked,
  incognitoBlocking,
  incognitoAllowed,
  tamperProtection,
  tamperLog,
  now,
  onUpdateFrictionLock,
  onUpdateIncognitoBlockingConfig,
  onUpdateTamperProtectionConfig,
  onClearTamperLog,
  onOpenExtensionSettings,
  onLockNow,
  onOpenUnlockModal,
}: FrictionLocksTabProps) {
  const newPinId = useId();
  const confirmPinId = useId();
  const pinErrorId = useId();
  const previewInputId = useId();

  const lock = settings.frictionLock;
  const hasPin = lock.pinHash !== null;
  const hasCooldown = lock.cooldownSeconds > 0;
  const hasPhrase = lock.phraseLockEnabled;
  const hasAnyLock = hasPin || hasCooldown || hasPhrase;
  const activeLayerCount = [hasPin, hasCooldown, hasPhrase].filter(Boolean).length;

  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSaving, setPinSaving] = useState(false);
  const [previewInput, setPreviewInput] = useState('');
  const [previewPasteNotice, setPreviewPasteNotice] = useState<string | null>(null);
  const [policyTarget, setPolicyTarget] =
    useState<PolicyTargetBrowser>('chrome_win');
  const [policyCopied, setPolicyCopied] = useState(false);
  const nowRef = useRef(now);
  nowRef.current = now;
  const [nowMs, setNowMs] = useState(() => nowRef.current().getTime());

  useEffect(() => {
    setNowMs(nowRef.current().getTime());
  }, [lock.unlockedUntil, isFrictionLocked]);

  const unlockedRemainingMs =
    lock.unlockedUntil !== null ? Math.max(0, lock.unlockedUntil - nowMs) : 0;
  const effectiveLocked =
    hasAnyLock &&
    (isFrictionLocked ||
      lock.unlockedUntil === null ||
      unlockedRemainingMs <= 0);
  const isTemporarilyUnlocked = hasAnyLock && !effectiveLocked;

  useEffect(() => {
    if (!isTemporarilyUnlocked) return;
    setNowMs(nowRef.current().getTime());
    const id = window.setInterval(
      () => setNowMs(nowRef.current().getTime()),
      1000,
    );
    return () => window.clearInterval(id);
  }, [isTemporarilyUnlocked]);

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (newPin.length < 4) {
      setPinError('PIN must be at least 4 characters.');
      return;
    }
    if (newPin.length > 32) {
      setPinError('PIN must be 32 characters or fewer.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('PIN entries do not match.');
      return;
    }
    setPinError(null);
    setPinSaving(true);
    try {
      const pinHash = await sha256Hex(newPin);
      const ok = await onUpdateFrictionLock({ pinHash });
      if (ok) {
        setNewPin('');
        setConfirmPin('');
      }
    } finally {
      setPinSaving(false);
    }
  };

  const handleRemovePin = async () => {
    setPinError(null);
    await onUpdateFrictionLock({ pinHash: null });
  };

  const handleToggleCooldown = async (enabled: boolean) => {
    await onUpdateFrictionLock({ cooldownSeconds: enabled ? 60 : 0 });
  };

  const handleTogglePhraseLock = async (enabled: boolean) => {
    await onUpdateFrictionLock({ phraseLockEnabled: enabled });
  };

  const handlePreviewPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    setPreviewPasteNotice('Paste blocked in Friction Phrase mode.');
  };

  let previewMatchLen = 0;
  for (let i = 0; i < previewInput.length && i < PREVIEW_SAMPLE_PHRASE.length; i += 1) {
    if (previewInput[i] === PREVIEW_SAMPLE_PHRASE[i]) {
      previewMatchLen += 1;
    } else {
      break;
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Friction Locks</h1>
          <p
            className="mt-1 text-xs leading-relaxed"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            Add intentional friction before loosening filters, pausing protection,
            or disabling schedules. Tightening rules always stays instant and
            friction-free.
          </p>
        </div>

        <span
          className="inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[10.5px] font-medium"
          style={{
            backgroundColor: effectiveLocked
              ? 'var(--fl-warning-subtle)'
              : hasAnyLock
                ? 'var(--fl-accent-subtle)'
                : 'var(--fl-surface)',
            borderColor: effectiveLocked
              ? 'var(--fl-warning-border)'
              : hasAnyLock
                ? 'var(--fl-accent-border)'
                : 'var(--fl-border)',
            color: effectiveLocked
              ? 'var(--fl-warning)'
              : hasAnyLock
                ? 'var(--fl-accent)'
                : 'var(--fl-text-muted)',
          }}
        >
          {effectiveLocked ? (
            <Lock className="h-3 w-3" aria-hidden="true" />
          ) : (
            <LockOpen className="h-3 w-3" aria-hidden="true" />
          )}
          <span>
            {effectiveLocked
              ? `${activeLayerCount} Lock${activeLayerCount === 1 ? '' : 's'} Armed`
              : hasAnyLock
                ? 'Temporarily Unlocked'
                : 'All Locks Off'}
          </span>
        </span>
      </header>

      {/* Active Temporary Unlock Session Banner */}
      {isTemporarilyUnlocked ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs"
          style={{
            backgroundColor: 'var(--fl-accent-subtle)',
            borderColor: 'var(--fl-accent-border)',
            color: 'var(--fl-text)',
          }}
        >
          <div className="flex items-center gap-2">
            <ShieldCheck
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <span>
              Settings unlocked for{' '}
              <strong className="tabular-nums font-mono">
                {formatRemainingMmSs(unlockedRemainingMs)}
              </strong>
              . Filter-loosening actions are currently permitted.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void onLockNow()}
            className="h-7 cursor-pointer rounded-md border px-2.5 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-accent-border)',
              color: 'var(--fl-accent)',
            }}
          >
            Lock Now
          </button>
        </div>
      ) : null}

      {/* Two-Column Layout */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Column: Lock Controls */}
        <div className="flex flex-col gap-4 lg:col-span-7">
          {/* Card 1: Local SHA-256 PIN Lock */}
          <section
            aria-label="PIN Lock"
            className="flex flex-col gap-4 rounded-lg border p-5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <KeyRound
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{ color: hasPin ? 'var(--fl-accent)' : 'var(--fl-text-muted)' }}
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-sm font-semibold">Local PIN Lock</h2>
                  <p
                    className="mt-0.5 text-[11.5px] leading-snug"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    Hashed locally with Web Crypto SHA-256 before saving. Your
                    plaintext PIN is never stored or transmitted.
                  </p>
                </div>
              </div>
              <span
                className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium"
                style={{
                  backgroundColor: hasPin
                    ? 'var(--fl-accent-subtle)'
                    : 'var(--fl-surface-elevated)',
                  borderColor: hasPin
                    ? 'var(--fl-accent-border)'
                    : 'var(--fl-border)',
                  color: hasPin ? 'var(--fl-accent)' : 'var(--fl-text-muted)',
                }}
              >
                {hasPin ? 'SHA-256 Active' : 'Off'}
              </span>
            </div>

            <form
              onSubmit={(e) => void handlePinSubmit(e)}
              className="flex flex-col gap-3 rounded-md border p-3.5"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={newPinId}
                    className="text-xs font-medium"
                    style={{ color: 'var(--fl-text-secondary)' }}
                  >
                    {hasPin ? 'New PIN' : 'Create PIN'}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id={newPinId}
                      name="newPin"
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="new-password"
                      minLength={4}
                      maxLength={32}
                      value={newPin}
                      aria-invalid={Boolean(pinError)}
                      aria-describedby={pinError ? pinErrorId : undefined}
                      onChange={(e) => {
                        setNewPin(e.target.value);
                        if (pinError) setPinError(null);
                      }}
                      placeholder="4+ digits or chars"
                      className="h-8 min-w-0 flex-1 rounded-md border px-2 font-mono text-xs"
                      style={{
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: pinError
                          ? 'var(--fl-error)'
                          : 'var(--fl-border)',
                        color: 'var(--fl-text)',
                      }}
                    />
                    <button
                      type="button"
                      aria-pressed={showPin}
                      aria-label={showPin ? 'Hide PIN input' : 'Show PIN input'}
                      onClick={() => setShowPin((prev) => !prev)}
                      className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border"
                      style={{
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      {showPin ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={confirmPinId}
                    className="text-xs font-medium"
                    style={{ color: 'var(--fl-text-secondary)' }}
                  >
                    Confirm PIN
                  </label>
                  <input
                    id={confirmPinId}
                    name="confirmPin"
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="new-password"
                    value={confirmPin}
                    aria-invalid={Boolean(pinError)}
                    aria-describedby={pinError ? pinErrorId : undefined}
                    onChange={(e) => {
                      setConfirmPin(e.target.value);
                      if (pinError) setPinError(null);
                    }}
                    placeholder="Repeat PIN"
                    className="h-8 rounded-md border px-2 font-mono text-xs"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: pinError
                        ? 'var(--fl-error)'
                        : 'var(--fl-border)',
                      color: 'var(--fl-text)',
                    }}
                  />
                </div>
              </div>

              {pinError ? (
                <div
                  id={pinErrorId}
                  role="alert"
                  className="flex items-center gap-1.5 text-[11.5px]"
                  style={{ color: 'var(--fl-error)' }}
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{pinError}</span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {hasPin ? (
                  <button
                    type="button"
                    onClick={() => void handleRemovePin()}
                    className="h-7 cursor-pointer rounded-md border px-2.5 text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-error-border)',
                      color: 'var(--fl-error)',
                    }}
                  >
                    Remove PIN
                  </button>
                ) : (
                  <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
                    5 failed attempts trigger a 60s lockout.
                  </span>
                )}
                <button
                  type="submit"
                  disabled={pinSaving}
                  className="h-7 cursor-pointer rounded-md border px-3 text-xs font-semibold disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--fl-accent)',
                    borderColor: 'var(--fl-accent)',
                    color: '#ffffff',
                  }}
                >
                  {pinSaving ? 'Hashing…' : hasPin ? 'Change PIN' : 'Set PIN'}
                </button>
              </div>
            </form>
          </section>

          {/* Card 2: 60-Second Cool-Down */}
          <section
            aria-label="60-Second Cool-Down"
            className="flex items-center justify-between gap-4 rounded-lg border p-5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="flex items-start gap-2.5">
              <Timer
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{
                  color: hasCooldown ? 'var(--fl-accent)' : 'var(--fl-text-muted)',
                }}
                aria-hidden="true"
              />
              <div>
                <h2 className="text-sm font-semibold">60-Second Cool-Down</h2>
                <p
                  className="mt-0.5 text-[11.5px] leading-snug"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Requires a live 60-second countdown modal before loosening
                  filters, disabling schedules, or unlocking settings.
                </p>
              </div>
            </div>
            <Switch
              checked={hasCooldown}
              aria-label="Enable 60-Second Cool-Down"
              onChange={(next) => void handleToggleCooldown(next)}
            />
          </section>

          {/* Card 3: 40-Character Friction-Phrase Unlock */}
          <section
            aria-label="40-Character Friction-Phrase Unlock"
            className="flex items-center justify-between gap-4 rounded-lg border p-5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="flex items-start gap-2.5">
              <Type
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{
                  color: hasPhrase ? 'var(--fl-accent)' : 'var(--fl-text-muted)',
                }}
                aria-hidden="true"
              />
              <div>
                <h2 className="text-sm font-semibold">
                  40-Character Friction-Phrase Unlock
                </h2>
                <p
                  className="mt-0.5 text-[11.5px] leading-snug"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Generates a random 40-character alphanumeric phrase with paste
                  disabled and live character-by-character verification.
                </p>
              </div>
            </div>
            <Switch
              checked={hasPhrase}
              aria-label="Enable 40-Character Friction-Phrase Unlock"
              onChange={(next) => void handleTogglePhraseLock(next)}
            />
          </section>

          {/* Card 4: Incognito / Private Mode Blocking */}
          <section
            id="incognito"
            data-fl-incognito-section="true"
            aria-label="Incognito-Mode Blocking"
            className="flex flex-col gap-4 rounded-lg border p-5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{
                    color: incognitoBlocking.enabled
                      ? 'var(--fl-accent)'
                      : 'var(--fl-text-muted)',
                  }}
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-sm font-semibold">
                    Incognito / Private Mode Blocking
                  </h2>
                  <p
                    className="mt-0.5 text-[11.5px] leading-snug"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    Standalone enforcement across private windows — choose rule
                    enforcement, a blocked screen, or automatic window closing.
                  </p>
                </div>
              </div>
              <Switch
                checked={incognitoBlocking.enabled}
                aria-label="Enable Incognito-Mode Blocking"
                onChange={(next) =>
                  void onUpdateIncognitoBlockingConfig({ enabled: next })
                }
              />
            </div>

            {settings.adultContent?.enabled &&
            settings.adultContent?.blockIncognito ? (
              <div
                data-fl-incognito-adult-override="true"
                className="flex items-start gap-2 rounded-md border px-3 py-2 text-[11.5px]"
                style={{
                  backgroundColor: 'var(--fl-accent-subtle)',
                  borderColor: 'var(--fl-accent-border)',
                  color: 'var(--fl-accent)',
                }}
              >
                <ShieldCheck
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  Adult Content Blocking&apos;s &ldquo;Disable Incognito&rdquo;
                  setting is currently active and forces{' '}
                  <strong>Auto-Close Windows</strong> regardless of the
                  standalone mode or schedule setting below.
                </span>
              </div>
            ) : null}

            {incognitoAllowed ? (
              <div
                className="inline-flex w-fit items-center gap-1.5 rounded border px-2 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--fl-accent-subtle)',
                  borderColor: 'var(--fl-accent-border)',
                  color: 'var(--fl-accent)',
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Incognito access: Granted</span>
              </div>
            ) : incognitoBlocking.warnWhenPermissionMissing ? (
              <div
                data-fl-incognito-permission-warning="true"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11.5px]"
                style={{
                  backgroundColor: 'var(--fl-warning-subtle)',
                  borderColor: 'var(--fl-warning-border)',
                  color: 'var(--fl-warning)',
                }}
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className="h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    Enable <strong>&ldquo;Allow in Incognito&rdquo;</strong> in
                    your browser&apos;s extension settings so FocusLayer can
                    enforce rules in private windows.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void onOpenExtensionSettings()}
                  className="h-7 cursor-pointer rounded border px-2.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-warning-border)',
                    color: 'var(--fl-warning)',
                  }}
                >
                  Open Extension Settings
                </button>
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              <span
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Enforcement Mode
              </span>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {INCOGNITO_MODES.map((opt) => {
                  const selected = incognitoBlocking.mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        void onUpdateIncognitoBlockingConfig({ mode: opt.id })
                      }
                      className="flex cursor-pointer flex-col gap-1 rounded-md border p-2.5 text-left transition-colors"
                      style={{
                        backgroundColor: selected
                          ? 'var(--fl-accent-subtle)'
                          : 'var(--fl-surface-elevated)',
                        borderColor: selected
                          ? 'var(--fl-accent-border)'
                          : 'var(--fl-border)',
                        color: selected
                          ? 'var(--fl-accent)'
                          : 'var(--fl-text)',
                      }}
                    >
                      <span className="text-xs font-semibold">{opt.label}</span>
                      <span
                        className="text-[10.5px] leading-snug"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        {opt.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="flex flex-col gap-2.5 border-t pt-3 text-xs"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span>
                  Only enforce during active Focus Schedules / strict Pomodoro
                </span>
                <Switch
                  checked={incognitoBlocking.blockDuringSchedulesOnly}
                  aria-label="Enforce Incognito blocking during schedules only"
                  onChange={(next) =>
                    void onUpdateIncognitoBlockingConfig({
                      blockDuringSchedulesOnly: next,
                    })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Warn when Incognito permission is missing</span>
                <Switch
                  checked={incognitoBlocking.warnWhenPermissionMissing}
                  aria-label="Warn when Incognito permission is missing"
                  onChange={(next) =>
                    void onUpdateIncognitoBlockingConfig({
                      warnWhenPermissionMissing: next,
                    })
                  }
                />
              </div>
            </div>
          </section>

          {/* Card 5: Uninstall Prevention & Tamper Protection */}
          <section
            id="tamper"
            data-fl-tamper-section="true"
            aria-label="Uninstall Prevention & Tamper Protection"
            className="flex flex-col gap-4 rounded-lg border p-5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <Lock
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{
                    color: tamperProtection.enabled
                      ? 'var(--fl-accent)'
                      : 'var(--fl-text-muted)',
                  }}
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-sm font-semibold">
                    Uninstall Prevention &amp; Tamper Protection
                  </h2>
                  <p
                    className="mt-0.5 text-[11.5px] leading-snug"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    Guards browser extension/settings pages during active locks
                    or schedules, logs tamper attempts locally, and generates
                    offline OS/Enterprise uninstall-lock policies.
                  </p>
                </div>
              </div>
              <Switch
                checked={tamperProtection.enabled}
                aria-label="Enable Uninstall Prevention & Tamper Protection"
                onChange={(next) =>
                  void onUpdateTamperProtectionConfig({ enabled: next })
                }
              />
            </div>

            {tamperProtection.enabled &&
            tamperProtection.onlyWhileLockedOrScheduled &&
            !hasAnyLock ? (
              <div
                className="flex items-center gap-2 rounded-md border px-3 py-2 text-[11.5px]"
                style={{
                  backgroundColor: 'var(--fl-warning-subtle)',
                  borderColor: 'var(--fl-warning-border)',
                  color: 'var(--fl-warning)',
                }}
              >
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  No Friction Lock is configured above. Set a PIN, cool-down, or
                  phrase lock (or disable &ldquo;only while locked or
                  scheduled&rdquo;) so the guard arms when you expect.
                </span>
              </div>
            ) : null}

            <div className="flex flex-col gap-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span>Guard Extensions / Add-ons page</span>
                <Switch
                  checked={tamperProtection.blockExtensionsPage}
                  aria-label="Guard browser extensions page"
                  onChange={(next) =>
                    void onUpdateTamperProtectionConfig({
                      blockExtensionsPage: next,
                    })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Guard Browser Flags &amp; Reset pages</span>
                <Switch
                  checked={tamperProtection.blockDeveloperToolsPages}
                  aria-label="Guard browser flags and reset pages"
                  onChange={(next) =>
                    void onUpdateTamperProtectionConfig({
                      blockDeveloperToolsPages: next,
                    })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>
                  Only enforce while Friction Lock or Focus Schedule is active
                </span>
                <Switch
                  checked={tamperProtection.onlyWhileLockedOrScheduled}
                  aria-label="Only enforce tamper guard while locked or scheduled"
                  onChange={(next) =>
                    void onUpdateTamperProtectionConfig({
                      onlyWhileLockedOrScheduled: next,
                    })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Log blocked tamper attempts locally</span>
                <Switch
                  checked={tamperProtection.logTamperAttempts}
                  aria-label="Log blocked tamper attempts locally"
                  onChange={(next) =>
                    void onUpdateTamperProtectionConfig({
                      logTamperAttempts: next,
                    })
                  }
                />
              </div>
            </div>

            {/* Tamper Attempt Log */}
            <div
              className="flex flex-col gap-2 border-t pt-3 text-xs"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  Recent Tamper Attempts ({tamperLog.events.length})
                </span>
                <button
                  type="button"
                  disabled={tamperLog.events.length === 0}
                  onClick={() => void onClearTamperLog()}
                  className="h-6 cursor-pointer rounded border px-2 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-secondary)',
                  }}
                >
                  Clear Log
                </button>
              </div>
              {tamperLog.events.length === 0 ? (
                <p
                  className="text-[11px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  No blocked tamper attempts recorded.
                </p>
              ) : (
                <ul
                  data-fl-tamper-attempts="true"
                  className="flex flex-col gap-1"
                >
                  {tamperLog.events.slice(0, 6).map((evt) => (
                    <li
                      key={evt.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5 font-mono text-[11px]"
                      style={{
                        backgroundColor: 'var(--fl-surface-elevated)',
                        borderColor: 'var(--fl-border)',
                      }}
                    >
                      <span className="truncate">{evt.sanitizedUrl}</span>
                      <span style={{ color: 'var(--fl-text-muted)' }}>
                        {evt.dateKey}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Offline OS / Enterprise Policy Generator */}
            {(() => {
              let runtimeExtId = '<EXTENSION_ID>';
              try {
                if (typeof browser.runtime?.id === 'string' && browser.runtime.id) {
                  runtimeExtId = browser.runtime.id;
                }
              } catch {
                runtimeExtId = '<EXTENSION_ID>';
              }
              const artifact = generateUninstallLockPolicy(
                policyTarget,
                runtimeExtId,
              );
              const handleCopyPolicy = () => {
                void navigator.clipboard?.writeText?.(artifact.content);
                setPolicyCopied(true);
                window.setTimeout(() => setPolicyCopied(false), 1800);
              };
              const handleDownloadPolicy = () => {
                const blob = new Blob([artifact.content], {
                  type: 'text/plain;charset=utf-8',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = artifact.filename;
                a.click();
                URL.revokeObjectURL(url);
              };

              return (
                <div
                  className="flex flex-col gap-2.5 border-t pt-3 text-xs"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  <div>
                    <h3 className="text-xs font-semibold">
                      Hard OS / Enterprise Uninstall Lock (Offline Policy Generator)
                    </h3>
                    <p
                      className="mt-0.5 text-[11px]"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      Browsers do not allow extensions to block their own removal
                      directly. Generate an optional OS-level policy file for
                      strict administrator-enforced lock-in.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {POLICY_TARGETS.map((target) => {
                      const active = policyTarget === target.id;
                      return (
                        <button
                          key={target.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setPolicyTarget(target.id)}
                          className="h-7 cursor-pointer rounded border px-2.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: active
                              ? 'var(--fl-segment-active-bg)'
                              : 'var(--fl-surface-elevated)',
                            borderColor: active
                              ? 'var(--fl-segment-active-bg)'
                              : 'var(--fl-border)',
                            color: active
                              ? 'var(--fl-segment-active-text)'
                              : 'var(--fl-text-muted)',
                          }}
                        >
                          {target.label}
                        </button>
                      );
                    })}
                  </div>

                  <textarea
                    readOnly
                    rows={6}
                    aria-label="Generated uninstall lock policy"
                    value={artifact.content}
                    className="w-full rounded-md border p-2.5 font-mono text-[10.5px] leading-relaxed"
                    style={{
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text)',
                    }}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="max-w-md text-[10.5px]"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      {artifact.instructions}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyPolicy}
                        className="h-7 cursor-pointer rounded border px-2.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text)',
                        }}
                      >
                        {policyCopied ? 'Copied' : 'Copy Policy'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadPolicy}
                        className="h-7 cursor-pointer rounded px-2.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'var(--fl-segment-active-bg)',
                          color: 'var(--fl-segment-active-text)',
                        }}
                      >
                        Download {artifact.filename}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </section>
        </div>

        {/* Right Column: Live Unlock Gate Preview & Recovery */}
        <aside
          aria-label="Unlock Gate Preview"
          className="flex flex-col gap-4 lg:col-span-5"
        >
          <div
            className="flex flex-col gap-4 rounded-lg border p-5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div>
              <h2 className="text-sm font-semibold">Unlock Gate Preview</h2>
              <p
                className="mt-0.5 text-[11.5px] leading-snug"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Try the paste-blocked phrase verification below. When locked,
                any filter-loosening action opens this gate automatically.
              </p>
            </div>

            <div
              className="flex flex-col gap-2.5 rounded-md border p-3.5"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium" style={{ color: 'var(--fl-text-secondary)' }}>
                  Sample 40-char phrase
                </span>
                <span
                  className="tabular-nums font-mono"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  {previewMatchLen} / 40 · Paste Blocked
                </span>
              </div>

              <div
                className="break-all rounded border px-2.5 py-2 font-mono text-[11.5px] leading-relaxed select-none"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                {[...PREVIEW_SAMPLE_PHRASE].map((ch, i) => {
                  const typed = previewInput[i];
                  const isUntyped = typed === undefined;
                  const isMatch = typed === ch;
                  return (
                    <span
                      key={i}
                      style={{
                        color: isUntyped
                          ? 'var(--fl-text-muted)'
                          : isMatch
                            ? 'var(--fl-accent)'
                            : 'var(--fl-error)',
                      }}
                    >
                      {ch}
                    </span>
                  );
                })}
              </div>

              <label htmlFor={previewInputId} className="sr-only">
                Practice typing the 40-character friction phrase
              </label>
              <input
                id={previewInputId}
                type="text"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={previewInput}
                onPaste={handlePreviewPaste}
                onDrop={(e) => {
                  e.preventDefault();
                  setPreviewPasteNotice('Drag-and-drop blocked.');
                }}
                onChange={(e) => {
                  setPreviewInput(e.target.value);
                  if (previewPasteNotice) setPreviewPasteNotice(null);
                }}
                placeholder="Try typing or pasting here…"
                className="h-8 rounded-md border px-2.5 font-mono text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />

              {previewPasteNotice ? (
                <p
                  role="status"
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--fl-warning)' }}
                >
                  {previewPasteNotice}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-2 border-t pt-3" style={{ borderColor: 'var(--fl-border)' }}>
              {effectiveLocked ? (
                <button
                  type="button"
                  onClick={() =>
                    onOpenUnlockModal({
                      actionLabel: 'Unlock settings for 10 minutes',
                    })
                  }
                  className="h-8 w-full cursor-pointer rounded-md border text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--fl-accent)',
                    borderColor: 'var(--fl-accent)',
                    color: '#ffffff',
                  }}
                >
                  Open Unlock Gate
                </button>
              ) : null}

              {hasPin ? (
                <button
                  type="button"
                  onClick={() =>
                    onOpenUnlockModal({
                      actionLabel: 'Reset forgotten PIN',
                      initialView: 'pin_recovery',
                    })
                  }
                  className="cursor-pointer py-1 text-center text-[11.5px] font-medium underline underline-offset-2"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Forgot PIN? Start 60s recovery
                </button>
              ) : null}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default FrictionLocksTab;
