import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  Timer,
  Type,
  X,
} from 'lucide-react';
import { sendRequest } from '../messaging/bus.ts';
import type { FrictionLockConfig, UnlockMethod } from '../types/index.ts';

export interface FrictionUnlockModalProps {
  open: boolean;
  frictionLock: FrictionLockConfig;
  actionLabel?: string;
  initialView?: 'default' | 'pin_recovery';
  compact?: boolean;
  now?: () => Date;
  onUnlocked: (unlockedUntil: number) => void | Promise<void>;
  onClose: () => void;
}

interface ActiveChallenge {
  challengeId: string;
  readyAt: number;
  expiresAt: number;
  phrase: string | null;
  startedAt: number;
}

const DEFAULT_NOW = (): Date => new Date();

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getAvailableMethods(config: FrictionLockConfig): UnlockMethod[] {
  const methods: UnlockMethod[] = [];
  if (config.pinHash !== null) methods.push('PIN');
  if (config.cooldownSeconds > 0) methods.push('COOLDOWN');
  if (config.phraseLockEnabled) methods.push('PHRASE');
  return methods;
}

export function FrictionUnlockModal(props: FrictionUnlockModalProps) {
  if (!props.open) return null;
  return <FrictionUnlockModalBody {...props} />;
}

function FrictionUnlockModalBody({
  frictionLock,
  actionLabel,
  initialView = 'default',
  compact = false,
  now = DEFAULT_NOW,
  onUnlocked,
  onClose,
}: FrictionUnlockModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const pinInputId = useId();
  const phraseInputId = useId();
  const pinErrorId = useId();
  const phraseErrorId = useId();
  const phraseHelpId = useId();
  const nowRef = useRef(now);
  nowRef.current = now;
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const availableMethods = getAvailableMethods(frictionLock);
  const defaultMethod: UnlockMethod = availableMethods[0] ?? 'PIN';
  const resolvedInitialView: 'default' | 'pin_recovery' =
    initialView === 'pin_recovery' && frictionLock.pinHash !== null
      ? 'pin_recovery'
      : 'default';

  const [view, setView] = useState<'default' | 'pin_recovery'>(
    resolvedInitialView,
  );
  const [method, setMethod] = useState<UnlockMethod>(defaultMethod);
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [typedPhrase, setTypedPhrase] = useState('');
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [challengeInvalid, setChallengeInvalid] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [challengeLoading, setChallengeLoading] = useState(false);
  const [challenge, setChallenge] = useState<ActiveChallenge | null>(null);
  const [recovery, setRecovery] = useState<ActiveChallenge | null>(null);
  const [nowMs, setNowMs] = useState(() => nowRef.current().getTime());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
    };
  }, []);

  // Manage native <dialog> lifecycle with happy-dom fallback
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      dialog.setAttribute('open', '');
    }

    return () => {
      if (typeof dialog.close === 'function') {
        if (dialog.open) {
          dialog.close();
        }
      } else {
        dialog.removeAttribute('open');
      }
    };
  }, []);

  const startChallenge = useCallback(
    async (
      targetMethod: 'COOLDOWN' | 'PHRASE',
      options?: { preserveError?: boolean },
    ) => {
      const seq = ++requestSeqRef.current;
      setChallengeLoading(true);
      if (!options?.preserveError) {
        setError(null);
      }
      setChallengeInvalid(false);
    setPasteNotice(null);
    setChallenge(null);
    if (targetMethod === 'PHRASE') {
      setTypedPhrase('');
    }
    try {
      const startedAt = nowRef.current().getTime();
      const res = await sendRequest('START_FRICTION_CHALLENGE', {
        method: targetMethod,
      });
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      if (!res.ok) {
        setChallenge(null);
        setError(res.message);
        return;
      }
      setChallenge({
        challengeId: res.data.challengeId,
        readyAt: res.data.readyAt,
        expiresAt: res.data.expiresAt,
        phrase: res.data.phrase,
        startedAt,
      });
      setNowMs(nowRef.current().getTime());
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setChallengeLoading(false);
      }
    }
  }, []);

  const startRecovery = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setChallengeLoading(true);
    setError(null);
    setChallengeInvalid(false);
    setRecovery(null);
    try {
      const startedAt = nowRef.current().getTime();
      const res = await sendRequest('START_PIN_RECOVERY');
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      if (!res.ok) {
        setRecovery(null);
        setError(res.message);
        return;
      }
      setRecovery({
        challengeId: res.data.challengeId,
        readyAt: res.data.readyAt,
        expiresAt: res.data.expiresAt,
        phrase: null,
        startedAt,
      });
      setNowMs(nowRef.current().getTime());
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setChallengeLoading(false);
      }
    }
  }, []);

  // Automatically start COOLDOWN / PHRASE challenge when switching to that tab
  useEffect(() => {
    if (view !== 'default') return;
    if (method === 'COOLDOWN' || method === 'PHRASE') {
      void startChallenge(method);
    } else {
      requestSeqRef.current += 1;
      setChallenge(null);
      setChallengeInvalid(false);
      setChallengeLoading(false);
    }
  }, [view, method, startChallenge]);

  // Automatically start PIN recovery countdown when entering recovery view
  useEffect(() => {
    if (view !== 'pin_recovery') return;
    void startRecovery();
  }, [view, startRecovery]);

  // Live ticker while a countdown timer is active (stops once expired)
  const activeTimer =
    view === 'pin_recovery'
      ? recovery
      : method === 'COOLDOWN'
        ? challenge
        : null;

  const timerTotalMs = activeTimer
    ? Math.max(1000, activeTimer.readyAt - activeTimer.startedAt)
    : 1000;
  const timerRemainingMs = activeTimer
    ? Math.max(0, activeTimer.readyAt - nowMs)
    : 0;
  const timerRemainingSec = Math.ceil(timerRemainingMs / 1000);
  const timerProgressPct = activeTimer
    ? Math.min(100, Math.round(((timerTotalMs - timerRemainingMs) / timerTotalMs) * 100))
    : 0;
  const timerExpired = Boolean(activeTimer && nowMs > activeTimer.expiresAt);
  const timerReady = Boolean(
    activeTimer && timerRemainingMs <= 0 && !timerExpired,
  );

  useEffect(() => {
    if (!activeTimer || timerExpired) return;
    const tick = () => setNowMs(nowRef.current().getTime());
    tick();
    const intervalMs = timerReady ? 1000 : 250;
    const id = window.setInterval(tick, intervalMs);
    return () => window.clearInterval(id);
  }, [activeTimer, timerReady, timerExpired]);

  const phraseText = challenge?.phrase ?? '';
  let matchingPrefixLen = 0;
  for (let i = 0; i < typedPhrase.length && i < phraseText.length; i += 1) {
    if (typedPhrase[i] === phraseText[i]) {
      matchingPrefixLen += 1;
    } else {
      break;
    }
  }
  const phraseExactMatch =
    phraseText.length > 0 && typedPhrase === phraseText;

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pin) {
      setError('Enter your PIN to unlock.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await sendRequest('VERIFY_FRICTION_UNLOCK', {
        method: 'PIN',
        value: pin,
      });
      if (!res.ok) {
        if (res.error === 'CHALLENGE_INVALID') {
          setChallengeInvalid(true);
        }
        setError(res.message);
        return;
      }
      setPin('');
      await onUnlocked(res.data.unlockedUntil);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCooldownUnlock = async () => {
    if (!challenge || !timerReady) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await sendRequest('VERIFY_FRICTION_UNLOCK', {
        method: 'COOLDOWN',
        challengeId: challenge.challengeId,
      });
      if (!res.ok) {
        if (res.error === 'CHALLENGE_INVALID') {
          setChallengeInvalid(true);
        }
        setError(res.message);
        return;
      }
      await onUnlocked(res.data.unlockedUntil);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePhraseSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!challenge || !phraseText) {
      setError('Wait for the verification phrase to load.');
      return;
    }
    if (typedPhrase !== phraseText) {
      setError('Typed phrase does not match exactly.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await sendRequest('VERIFY_FRICTION_UNLOCK', {
        method: 'PHRASE',
        challengeId: challenge.challengeId,
        value: typedPhrase,
      });
      if (!res.ok) {
        setError(res.message);
        await startChallenge('PHRASE', { preserveError: true });
        return;
      }
      await onUnlocked(res.data.unlockedUntil);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteRecovery = async () => {
    if (!recovery || !timerReady) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await sendRequest('COMPLETE_PIN_RECOVERY', {
        challengeId: recovery.challengeId,
      });
      if (!res.ok) {
        if (res.error === 'CHALLENGE_INVALID') {
          setChallengeInvalid(true);
        }
        setError(res.message);
        return;
      }
      await onUnlocked(res.data.unlockedUntil);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBlockPaste = (
    e: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    e.preventDefault();
    setPasteNotice('Paste blocked — type each character manually.');
  };

  const handleBlockDrop = (
    e: DragEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    e.preventDefault();
    setPasteNotice('Drag-and-drop blocked — type each character manually.');
  };

  const widthStyle = compact
    ? { width: 'min(328px, calc(100vw - 24px))' }
    : { width: 'min(440px, calc(100vw - 32px))' };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="fl-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      style={{
        ...widthStyle,
        position: compact ? 'fixed' : undefined,
        inset: compact ? '0' : undefined,
        zIndex: compact ? 50 : undefined,
        margin: compact ? 'auto' : undefined,
      }}
    >
      <div
        className={`flex flex-col gap-3 rounded-lg border shadow-xl ${
          compact ? 'p-3.5' : 'p-5'
        }`}
        style={{
          backgroundColor: 'var(--fl-surface-elevated)',
          borderColor: 'var(--fl-border)',
          color: 'var(--fl-text)',
        }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <span
              className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border"
              style={{
                backgroundColor: 'var(--fl-warning-subtle)',
                borderColor: 'var(--fl-warning-border)',
                color: 'var(--fl-warning)',
              }}
              aria-hidden="true"
            >
              {view === 'pin_recovery' ? (
                <ShieldAlert className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
            </span>
            <div className="min-w-0">
              <h2 id={titleId} className="text-sm font-semibold tracking-tight">
                {view === 'pin_recovery'
                  ? 'PIN Recovery Wait'
                  : 'Friction Lock Active'}
              </h2>
              <p
                className="mt-0.5 text-[11.5px] leading-snug"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                {view === 'pin_recovery'
                  ? 'Stay on this dialog for 60 uninterrupted seconds to clear your forgotten PIN and unlock for 10 minutes.'
                  : actionLabel
                    ? `Unlock to continue: ${actionLabel}`
                    : 'Complete a verification step to grant a 10-minute unlock window.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close unlock dialog"
            onClick={onClose}
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border opacity-80 hover:opacity-100"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Method Tabs */}
        {view === 'default' && availableMethods.length > 1 ? (
          <div
            role="tablist"
            aria-label="Unlock method"
            className="grid gap-1 rounded-md border p-0.5"
            style={{
              gridTemplateColumns: `repeat(${availableMethods.length}, minmax(0, 1fr))`,
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            {availableMethods.map((m) => {
              const selected = method === m;
              const Icon =
                m === 'PIN' ? KeyRound : m === 'COOLDOWN' ? Timer : Type;
              const label =
                m === 'PIN'
                  ? 'PIN'
                  : m === 'COOLDOWN'
                    ? `${frictionLock.cooldownSeconds}s Timer`
                    : '40-Char Phrase';
              return (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    requestSeqRef.current += 1;
                    setChallenge(null);
                    setError(null);
                    setChallengeInvalid(false);
                    setPasteNotice(null);
                    setMethod(m);
                  }}
                  className="inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors"
                  style={
                    selected
                      ? {
                          backgroundColor: 'var(--fl-segment-active-bg)',
                          color: 'var(--fl-segment-active-text)',
                        }
                      : {
                          backgroundColor: 'transparent',
                          color: 'var(--fl-text-muted)',
                        }
                  }
                >
                  <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Error Alert */}
        {error ? (
          <div
            id={method === 'PIN' ? pinErrorId : phraseErrorId}
            role="alert"
            className="flex items-start gap-2 rounded-md border px-2.5 py-2 text-[11.5px]"
            style={{
              backgroundColor: 'var(--fl-error-subtle)',
              borderColor: 'var(--fl-error-border)',
              color: 'var(--fl-error)',
            }}
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        {/* View: Forgot-PIN 60s Recovery */}
        {view === 'pin_recovery' ? (
          <div className="flex flex-col gap-3">
            <div
              className="flex flex-col gap-2 rounded-md border p-3"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--fl-text-muted)' }}>
                  Recovery countdown
                </span>
                <span
                  data-fl-recovery-timer="true"
                  className="tabular-nums font-mono text-sm font-semibold"
                  style={{
                    color: timerReady ? 'var(--fl-accent)' : 'var(--fl-warning)',
                  }}
                >
                  {challengeLoading ? '--:--' : formatClock(timerRemainingSec)}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="PIN recovery countdown progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={timerProgressPct}
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--fl-border)' }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${timerProgressPct}%`,
                    backgroundColor: timerReady
                      ? 'var(--fl-accent)'
                      : 'var(--fl-warning)',
                  }}
                />
              </div>
              <p
                className="text-[11px] leading-snug"
                style={{
                  color: timerExpired ? 'var(--fl-error)' : 'var(--fl-text-muted)',
                }}
              >
                {timerExpired
                  ? 'Recovery timer expired. Restart to begin a new 60-second wait.'
                  : timerReady
                    ? 'Recovery wait complete. Confirm below to clear your forgotten PIN.'
                    : 'Closing or cancelling now will interrupt this 60-second recovery.'}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  requestSeqRef.current += 1;
                  setRecovery(null);
                  setError(null);
                  setChallengeInvalid(false);
                  setView('default');
                }}
                className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                Back
              </button>
              <div className="flex items-center gap-2">
                {timerExpired || challengeInvalid ? (
                  <button
                    type="button"
                    disabled={challengeLoading}
                    onClick={() => void startRecovery()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-3 text-xs font-medium disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-secondary)',
                    }}
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>Restart Recovery</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={
                    !timerReady ||
                    timerExpired ||
                    challengeInvalid ||
                    submitting ||
                    challengeLoading
                  }
                  onClick={() => void handleCompleteRecovery()}
                  className="h-8 cursor-pointer rounded-md border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--fl-accent)',
                    borderColor: 'var(--fl-accent)',
                    color: '#ffffff',
                  }}
                >
                  {submitting ? 'Resetting…' : 'Reset PIN & Unlock'}
                </button>
              </div>
            </div>
          </div>
        ) : method === 'PIN' ? (
          /* View: PIN Unlock */
          <form onSubmit={(e) => void handlePinSubmit(e)} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor={pinInputId}
                className="text-xs font-medium"
                style={{ color: 'var(--fl-text-secondary)' }}
              >
                Enter your PIN
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id={pinInputId}
                  name="pin"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="current-password"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                  value={pin}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? pinErrorId : undefined}
                  onChange={(e) => {
                    setPin(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Enter local PIN"
                  className="h-9 min-w-0 flex-1 rounded-md border px-2.5 text-sm font-mono tracking-wider"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: error ? 'var(--fl-error)' : 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                />
                <button
                  type="button"
                  aria-pressed={showPin}
                  aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                  onClick={() => setShowPin((prev) => !prev)}
                  className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }}
                >
                  {showPin ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  requestSeqRef.current += 1;
                  setChallenge(null);
                  setRecovery(null);
                  setError(null);
                  setChallengeInvalid(false);
                  setView('pin_recovery');
                }}
                className="cursor-pointer text-[11.5px] font-medium underline underline-offset-2"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Forgot PIN? Start 60s recovery
              </button>
            </div>

            <div className="flex items-center justify-end gap-2 border-t pt-2.5" style={{ borderColor: 'var(--fl-border)' }}>
              <button
                type="button"
                onClick={onClose}
                className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-8 cursor-pointer rounded-md border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-accent)',
                  borderColor: 'var(--fl-accent)',
                  color: '#ffffff',
                }}
              >
                {submitting ? 'Verifying…' : 'Unlock'}
              </button>
            </div>
          </form>
        ) : method === 'COOLDOWN' ? (
          /* View: Cool-Down Timer Unlock */
          <div className="flex flex-col gap-3">
            <div
              className="flex flex-col gap-2 rounded-md border p-3"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--fl-text-muted)' }}>
                  Cool-down remaining
                </span>
                <span
                  data-fl-cooldown-timer="true"
                  className="tabular-nums font-mono text-sm font-semibold"
                  style={{
                    color: timerReady ? 'var(--fl-accent)' : 'var(--fl-warning)',
                  }}
                >
                  {challengeLoading ? '--:--' : formatClock(timerRemainingSec)}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Cool-down timer progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={timerProgressPct}
                className="h-1.5 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--fl-border)' }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${timerProgressPct}%`,
                    backgroundColor: timerReady
                      ? 'var(--fl-accent)'
                      : 'var(--fl-warning)',
                  }}
                />
              </div>
              <p
                className="text-[11px] leading-snug"
                style={{
                  color: timerExpired ? 'var(--fl-error)' : 'var(--fl-text-muted)',
                }}
              >
                {timerExpired
                  ? 'Cool-down expired. Restart to start a new timer.'
                  : timerReady
                    ? 'Cool-down finished. You can unlock settings for 10 minutes.'
                    : 'Pause briefly to confirm this change is intentional.'}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                Cancel
              </button>
              {timerExpired || challengeInvalid ? (
                <button
                  type="button"
                  disabled={challengeLoading}
                  onClick={() => void startChallenge('COOLDOWN')}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-3 text-xs font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-secondary)',
                  }}
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>Restart Timer</span>
                </button>
              ) : null}
              <button
                type="button"
                disabled={
                  !timerReady ||
                  timerExpired ||
                  challengeInvalid ||
                  submitting ||
                  challengeLoading
                }
                onClick={() => void handleCooldownUnlock()}
                className="h-8 cursor-pointer rounded-md border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-accent)',
                  borderColor: 'var(--fl-accent)',
                  color: '#ffffff',
                }}
              >
                {submitting ? 'Unlocking…' : 'Unlock'}
              </button>
            </div>
          </div>
        ) : (
          /* View: 40-Character Friction Phrase Unlock */
          <form onSubmit={(e) => void handlePhraseSubmit(e)} className="flex flex-col gap-3">
            <div
              className="flex flex-col gap-2 rounded-md border p-3"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span style={{ color: 'var(--fl-text-muted)' }}>
                  Type this exact phrase:
                </span>
                <button
                  type="button"
                  disabled={challengeLoading}
                  onClick={() => void startChallenge('PHRASE')}
                  className="inline-flex cursor-pointer items-center gap-1 font-medium underline-offset-2 hover:underline disabled:opacity-50"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>New Phrase</span>
                </button>
              </div>
              <div
                data-fl-target-phrase="true"
                className="break-all rounded border px-2.5 py-2 font-mono text-[12px] leading-relaxed tracking-wide select-none"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                {challengeLoading || !phraseText
                  ? 'Generating 40-character phrase…'
                  : [...phraseText].map((ch, i) => {
                      const typed = typedPhrase[i];
                      const isUntyped = typed === undefined;
                      const isMatch = typed === ch;
                      return (
                        <span
                          key={i}
                          data-state={
                            isUntyped
                              ? 'pending'
                              : isMatch
                                ? 'match'
                                : 'mismatch'
                          }
                          style={{
                            color: isUntyped
                              ? 'var(--fl-text-muted)'
                              : isMatch
                                ? 'var(--fl-accent)'
                                : 'var(--fl-error)',
                            backgroundColor:
                              !isUntyped && !isMatch
                                ? 'var(--fl-error-subtle)'
                                : 'transparent',
                            borderRadius: '2px',
                          }}
                        >
                          {ch}
                        </span>
                      );
                    })}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={phraseInputId}
                  className="text-xs font-medium"
                  style={{ color: 'var(--fl-text-secondary)' }}
                >
                  Verification phrase
                </label>
                <span
                  id={phraseHelpId}
                  className="tabular-nums font-mono text-[10.5px]"
                  style={{
                    color: phraseExactMatch
                      ? 'var(--fl-accent)'
                      : 'var(--fl-text-muted)',
                  }}
                >
                  {matchingPrefixLen} / {phraseText.length || 40} · Paste Blocked
                </span>
              </div>
              <textarea
                id={phraseInputId}
                name="phrase"
                rows={2}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={typedPhrase}
                aria-invalid={Boolean(error)}
                aria-describedby={
                  error ? `${phraseHelpId} ${phraseErrorId}` : phraseHelpId
                }
                onPaste={handleBlockPaste}
                onDrop={handleBlockDrop}
                onChange={(e) => {
                  setTypedPhrase(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Type every character manually…"
                className="w-full resize-none rounded-md border px-2.5 py-2 font-mono text-xs leading-relaxed"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: error ? 'var(--fl-error)' : 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
              {pasteNotice ? (
                <p
                  role="status"
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--fl-warning)' }}
                >
                  {pasteNotice}
                </p>
              ) : null}
            </div>

            <div
              className="flex items-center justify-end gap-2 border-t pt-2.5"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <button
                type="button"
                onClick={onClose}
                className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!phraseExactMatch || submitting || challengeLoading}
                className="h-8 cursor-pointer rounded-md border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--fl-accent)',
                  borderColor: 'var(--fl-accent)',
                  color: '#ffffff',
                }}
              >
                {submitting ? 'Verifying…' : 'Unlock'}
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}

export default FrictionUnlockModal;
