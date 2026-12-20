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
import { Switch } from '../../../src/components/Switch.tsx';
import type { GlobalSettings } from '../../../src/types/index.ts';
import { sha256Hex } from '../../../src/utils/crypto.ts';

export interface FrictionLocksTabProps {
  settings: GlobalSettings;
  isFrictionLocked: boolean;
  now: () => Date;
  onUpdateFrictionLock: (config: {
    pinHash?: string | null;
    cooldownSeconds?: number;
    phraseLockEnabled?: boolean;
  }) => Promise<boolean>;
  onLockNow: () => Promise<boolean>;
  onOpenUnlockModal: (opts?: {
    actionLabel?: string;
    initialView?: 'default' | 'pin_recovery';
  }) => void;
}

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
  now,
  onUpdateFrictionLock,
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
