import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { Switch } from '../../../src/components/Switch.tsx';
import { getLocalDateKey } from '../../../src/storage/defaults.ts';
import {
  validateImportPayload,
  type ValidationIssue,
} from '../../../src/storage/store.ts';
import {
  PLATFORM_IDS,
  type FocusLayerExportV1,
  type GlobalSettings,
  type IntentionalityConfig,
  type PlatformId,
  type SyncStatusSnapshot,
} from '../../../src/types/index.ts';
import { PLATFORM_DISPLAY_NAMES } from '../tabs.ts';

export interface BackupSettingsTabProps {
  settings: GlobalSettings;
  isFrictionLocked: boolean;
  storageBytesEstimate: number;
  syncStatus: SyncStatusSnapshot | null;
  syncBusy: boolean;
  onUpdateIntentionality: (next: IntentionalityConfig) => Promise<boolean>;
  onUpdateSyncConfig: (patch: {
    enabled?: boolean;
    autoSync?: boolean;
    deviceLabel?: string;
  }) => Promise<boolean>;
  onSyncPushNow: () => Promise<boolean>;
  onSyncPullNow: () => Promise<boolean>;
  onSyncClearRemote: () => Promise<boolean>;
  onRefreshSyncStatus: () => Promise<void>;
  onExportJson: (includeAnalytics: boolean) => Promise<FocusLayerExportV1 | null>;
  onImportJson: (payload: FocusLayerExportV1) => Promise<boolean>;
  onResetAllSwitchesOff: () => Promise<void>;
  onResetAllSettings: () => Promise<void>;
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file.'));
    reader.readAsText(file);
  });
}

function triggerJsonDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BackupSettingsTab({
  settings,
  isFrictionLocked,
  storageBytesEstimate,
  syncStatus,
  syncBusy,
  onUpdateIntentionality,
  onUpdateSyncConfig,
  onSyncPushNow,
  onSyncPullNow,
  onSyncClearRemote,
  onRefreshSyncStatus,
  onExportJson,
  onImportJson,
  onResetAllSwitchesOff,
  onResetAllSettings,
}: BackupSettingsTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resetDialogRef = useRef<HTMLDialogElement | null>(null);
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (exportTimerRef.current !== null) {
        clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  const [includeAnalytics, setIncludeAnalytics] = useState(false);
  const [deviceLabelDraft, setDeviceLabelDraft] = useState(
    settings.syncConfig?.deviceLabel ?? 'This Browser',
  );
  useEffect(() => {
    setDeviceLabelDraft(settings.syncConfig?.deviceLabel ?? 'This Browser');
  }, [settings.syncConfig?.deviceLabel]);
  const [importPreview, setImportPreview] = useState<FocusLayerExportV1 | null>(
    null,
  );
  const [importIssues, setImportIssues] = useState<ValidationIssue[]>([]);
  const [importParseError, setImportParseError] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const intentionality = settings.intentionality;

  const handleToggleIntentPlatform = async (pid: PlatformId) => {
    const nextPlatforms = intentionality.platforms.includes(pid)
      ? intentionality.platforms.filter((id) => id !== pid)
      : [...intentionality.platforms, pid];
    await onUpdateIntentionality({
      ...intentionality,
      platforms: nextPlatforms,
    });
  };

  const handleExportClick = async () => {
    const exported = await onExportJson(includeAnalytics);
    if (!exported) return;
    const filename = `focuslayer-backup-${getLocalDateKey()}.json`;
    triggerJsonDownload(filename, JSON.stringify(exported, null, 2));
    setExportStatus(`Exported ${filename}`);
    if (exportTimerRef.current !== null) {
      clearTimeout(exportTimerRef.current);
    }
    exportTimerRef.current = setTimeout(() => {
      exportTimerRef.current = null;
      setExportStatus(null);
    }, 3000);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportPreview(null);
    setImportIssues([]);
    setImportParseError(null);

    let parsed: unknown;
    try {
      const text = await readFileAsText(file);
      parsed = JSON.parse(text);
    } catch (err) {
      setImportParseError(
        `Invalid JSON file: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    const validation = validateImportPayload(parsed);
    if (!validation.ok) {
      setImportIssues(validation.issues);
      return;
    }

    setImportPreview(validation.data);
  };

  const handleApplyImport = async () => {
    if (!importPreview) return;
    const ok = await onImportJson(importPreview);
    if (ok) {
      setImportPreview(null);
      setImportIssues([]);
      setImportParseError(null);
    }
  };

  const openResetDialog = () => {
    const dialog = resetDialogRef.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) {
        try {
          dialog.showModal();
          return;
        } catch {
          // Fallback
        }
      }
    }
    dialog.open = true;
  };

  const closeResetDialog = () => {
    const dialog = resetDialogRef.current;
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
  };

  const previewEnabledLimits = importPreview
    ? Object.values(importPreview.data.limits).filter((l) => l.enabled).length
    : 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Backup &amp; Settings
        </h1>
        <p className="text-[13px]" style={{ color: 'var(--fl-text-muted)' }}>
          Portable configuration with free native browser sync and zero third-party
          servers.
        </p>
      </header>

      {/* Card 0: Cross-Device Settings Sync & Cloud Backup */}
      <section
        id="sync"
        data-fl-sync-section="true"
        aria-labelledby="fl-sync-heading"
        className="flex flex-col gap-4 rounded-md border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Cloud
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{
                color: syncStatus?.enabled
                  ? 'var(--fl-accent)'
                  : 'var(--fl-text-muted)',
              }}
              aria-hidden="true"
            />
            <div className="flex flex-col gap-1">
              <h2 id="fl-sync-heading" className="text-sm font-semibold">
                Cross-Device Settings Sync &amp; Cloud Backup
              </h2>
              <p className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
                Uses your browser&apos;s built-in sync profile (Chrome, Edge, or
                Firefox Sync) with UTF-8 chunking and SHA-256 verification. PIN
                hashes, site passwords, monitored identities, uploaded images, and
                analytics logs stay strictly local.
              </p>
            </div>
          </div>
          <Switch
            size="md"
            checked={settings.syncConfig?.enabled === true}
            aria-label="Enable Cross-Device Browser Sync"
            onChange={(next) => void onUpdateSyncConfig({ enabled: next })}
          />
        </div>

        <div
          className="grid grid-cols-1 gap-3 rounded-md border p-3.5 text-xs sm:grid-cols-2"
          style={{
            backgroundColor: 'var(--fl-surface-low)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span>Auto-sync changes across devices</span>
            <Switch
              checked={settings.syncConfig?.autoSync === true}
              aria-label="Enable Automatic Cross-Device Sync"
              onChange={(next) => void onUpdateSyncConfig({ autoSync: next })}
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={deviceLabelDraft}
              maxLength={60}
              aria-label="Device name for sync"
              placeholder="Device name (e.g. Work Laptop)"
              onChange={(e) => setDeviceLabelDraft(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded border px-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            />
            <button
              type="button"
              onClick={() => {
                const cleaned = deviceLabelDraft.trim();
                if (!cleaned) return;
                void onUpdateSyncConfig({ deviceLabel: cleaned });
              }}
              className="h-7 shrink-0 cursor-pointer rounded border px-2.5 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              Save
            </button>
          </div>
        </div>

        <div
          data-fl-sync-status="true"
          className="grid grid-cols-1 gap-2 rounded-md border p-3 font-mono text-[11px] sm:grid-cols-2"
          style={{
            backgroundColor: 'var(--fl-surface-low)',
            borderColor: 'var(--fl-border)',
            color: 'var(--fl-text-secondary)',
          }}
        >
          <span>
            Local sync size:{' '}
            {syncStatus
              ? `${Math.max(1, Math.round(syncStatus.localBytesEstimate / 1024))} KB / ${Math.floor(syncStatus.quotaBytes / 1024)} KB`
              : 'Loading…'}
          </span>
          <span>
            Last sync:{' '}
            {syncStatus?.lastSyncedAt
              ? `${syncStatus.lastSyncDirection ?? 'sync'} · ${new Date(syncStatus.lastSyncedAt).toLocaleString()}`
              : 'Never'}
          </span>
          {syncStatus?.remoteMeta ? (
            <>
              <span>
                Cloud backup: {syncStatus.remoteMeta.deviceLabel} (
                {Math.max(1, Math.round(syncStatus.remoteMeta.byteLength / 1024))}{' '}
                KB, {syncStatus.remoteMeta.chunkCount} chunks)
              </span>
              <span>
                {syncStatus.remoteMeta.profileCount} profiles ·{' '}
                {syncStatus.remoteMeta.blocklistCount} blocked ·{' '}
                {syncStatus.remoteMeta.scheduleCount} schedules
              </span>
            </>
          ) : (
            <span className="sm:col-span-2" style={{ color: 'var(--fl-text-muted)' }}>
              {syncStatus && !syncStatus.available
                ? 'Browser sync storage is unavailable in this environment.'
                : 'No cloud backup stored in browser sync yet.'}
            </span>
          )}
        </div>

        {syncStatus?.hasRemoteNewer ? (
          <div
            data-fl-sync-remote-newer="true"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11.5px]"
            style={{
              backgroundColor: 'var(--fl-accent-subtle)',
              borderColor: 'var(--fl-accent-border)',
              color: 'var(--fl-accent)',
            }}
          >
            <span>
              A newer cloud backup from{' '}
              <strong>
                {syncStatus.remoteMeta?.deviceLabel ?? 'another device'}
              </strong>{' '}
              is available to pull.
            </span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncBusy || (syncStatus !== null && !syncStatus.available)}
            onClick={() => void onSyncPushNow()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: 'var(--fl-segment-active-bg)',
              color: 'var(--fl-segment-active-text)',
            }}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Push to Browser Sync
          </button>
          <button
            type="button"
            disabled={syncBusy || !syncStatus?.remoteMeta}
            onClick={() => void onSyncPullNow()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: 'var(--fl-surface-low)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text)',
            }}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Pull &amp; Restore
          </button>
          <button
            type="button"
            disabled={syncBusy}
            onClick={() => void onRefreshSyncStatus()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: 'var(--fl-surface-low)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text)',
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            disabled={syncBusy || !syncStatus?.remoteMeta}
            onClick={() => void onSyncClearRemote()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: 'var(--fl-surface-low)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-error)',
            }}
          >
            Clear Cloud Copy
          </button>
        </div>
      </section>

      {/* Card 1: Intentionality Prompt */}
      <section
        aria-labelledby="fl-intent-heading"
        className="flex flex-col gap-4 rounded-md border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 id="fl-intent-heading" className="text-sm font-semibold">
              Intentionality Prompt (&ldquo;Why are you here?&rdquo;)
            </h2>
            <p className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
              Pause autopilot visits with a quick overlay offering direct routes
              to Search, DMs, Creator Post, or a timed break.
            </p>
          </div>
          <Switch
            size="md"
            checked={intentionality.enabled}
            aria-label="Enable Intentionality Prompt"
            onChange={(next) =>
              void onUpdateIntentionality({ ...intentionality, enabled: next })
            }
          />
        </div>

        <div className="flex flex-col gap-2">
          <span
            className="text-xs font-medium"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            Enabled sites
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {PLATFORM_IDS.map((pid) => {
              const active = intentionality.platforms.includes(pid);
              return (
                <button
                  key={pid}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void handleToggleIntentPlatform(pid)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded border px-2.5 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: active
                      ? 'var(--fl-accent-subtle)'
                      : 'var(--fl-surface-low)',
                    borderColor: active
                      ? 'var(--fl-accent-border)'
                      : 'var(--fl-border)',
                    color: active ? 'var(--fl-accent)' : 'var(--fl-text-muted)',
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor: active
                        ? 'var(--fl-accent)'
                        : 'var(--fl-border-hover)',
                    }}
                    aria-hidden="true"
                  />
                  {PLATFORM_DISPLAY_NAMES[pid]}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
          style={{ borderColor: 'var(--fl-border)' }}
        >
          <label htmlFor="fl-intent-delay" className="text-xs font-medium">
            Pause countdown duration
          </label>
          <select
            id="fl-intent-delay"
            value={intentionality.delaySeconds}
            onChange={(e) =>
              void onUpdateIntentionality({
                ...intentionality,
                delaySeconds: Number(e.target.value),
              })
            }
            className="h-8 cursor-pointer rounded-md border px-2.5 text-xs"
            style={{
              backgroundColor: 'var(--fl-surface-low)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text)',
            }}
          >
            <option value={0}>0 seconds (no lock)</option>
            <option value={3}>3 seconds</option>
            <option value={5}>5 seconds</option>
            <option value={10}>10 seconds</option>
          </select>
        </div>
      </section>

      {/* Card 2: Export / Import JSON */}
      <section
        aria-labelledby="fl-backup-heading"
        className="rounded-md border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <h2 id="fl-backup-heading" className="sr-only">
          Export and Import Configuration
        </h2>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Export */}
          <div className="flex flex-col justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <h3 className="text-sm font-semibold">Export JSON Backup</h3>
              <p
                className="text-xs leading-relaxed"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Downloads a timestamped JSON file containing all profiles,
                switches, schedules, daily limits, keywords, whitelists, and
                zapped selectors. PIN hashes are excluded.
              </p>
              <label
                className="mt-1 inline-flex cursor-pointer items-center gap-2 text-xs"
                style={{ color: 'var(--fl-text-secondary)' }}
              >
                <input
                  type="checkbox"
                  checked={includeAnalytics}
                  onChange={(e) => setIncludeAnalytics(e.target.checked)}
                  className="h-3.5 w-3.5 cursor-pointer rounded"
                />
                <span>Include 12-week analytics history</span>
              </label>
            </div>

            <div className="flex flex-col items-start gap-2">
              <button
                type="button"
                onClick={() => void handleExportClick()}
                className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md px-4 text-xs font-semibold transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--fl-segment-active-bg)',
                  color: 'var(--fl-segment-active-text)',
                }}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export JSON
              </button>
              <div className="flex items-center gap-3">
                <span
                  className="tabular-nums font-mono text-[11px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Local storage: ~{Math.max(1, Math.round(storageBytesEstimate / 1024))} KB
                </span>
                {exportStatus ? (
                  <span
                    role="status"
                    className="text-[11px] font-medium"
                    style={{ color: 'var(--fl-accent)' }}
                  >
                    {exportStatus}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Import */}
          <div
            className="flex flex-col gap-3 lg:border-l lg:pl-6"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <h3 className="text-sm font-semibold">Import JSON Backup</h3>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              aria-label="Import JSON backup file"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[112px] cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed p-4 text-center transition-colors"
              style={{
                backgroundColor: 'var(--fl-surface-low)',
                borderColor: 'var(--fl-border-hover)',
                color: 'var(--fl-text)',
              }}
            >
              <Upload
                className="h-5 w-5"
                style={{ color: 'var(--fl-text-muted)' }}
                aria-hidden="true"
              />
              <span className="text-xs font-medium">
                Click to select a FocusLayer JSON backup
              </span>
              <span
                className="text-[11px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Validated locally with Zod before any changes apply.
              </span>
            </button>

            {importParseError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border p-3 text-xs"
                style={{
                  backgroundColor: 'var(--fl-error-subtle)',
                  borderColor: 'var(--fl-error-border)',
                  color: 'var(--fl-error)',
                }}
              >
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{importParseError}</span>
              </div>
            ) : null}

            {importIssues.length > 0 ? (
              <div
                role="alert"
                className="flex flex-col gap-1.5 rounded-md border p-3 text-xs"
                style={{
                  backgroundColor: 'var(--fl-error-subtle)',
                  borderColor: 'var(--fl-error-border)',
                  color: 'var(--fl-error)',
                }}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    Import validation failed ({importIssues.length} issue
                    {importIssues.length === 1 ? '' : 's'})
                  </span>
                </div>
                <ul className="list-inside list-disc space-y-0.5 font-mono text-[11px]">
                  {importIssues.slice(0, 6).map((issue, idx) => (
                    <li key={`${issue.path}-${idx}`}>
                      {issue.path}: {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {importPreview ? (
              <div
                data-fl-import-preview="true"
                className="flex flex-col gap-3 rounded-md border p-3 text-xs"
                style={{
                  backgroundColor: 'var(--fl-accent-subtle)',
                  borderColor: 'var(--fl-accent-border)',
                }}
              >
                <div
                  className="flex items-center gap-1.5 font-semibold"
                  style={{ color: 'var(--fl-accent)' }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Backup validated — Ready to apply</span>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px]">
                  <span>
                    Profiles: {Object.keys(importPreview.data.profiles).length}
                  </span>
                  <span>Schedules: {importPreview.data.schedules.length}</span>
                  <span>Active limits: {previewEnabledLimits}</span>
                  <span>Keywords: {importPreview.data.keywords.length}</span>
                  <span>Whitelist: {importPreview.data.whitelist.length}</span>
                  <span>Zapped: {importPreview.data.zapped.length}</span>
                  <span className="col-span-2">
                    Analytics:{' '}
                    {importPreview.data.analytics
                      ? `${Object.keys(importPreview.data.analytics).length} records`
                      : 'Not included'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleApplyImport()}
                    className="h-7 cursor-pointer rounded px-3 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--fl-accent)',
                      color: '#09090b',
                    }}
                  >
                    Apply Import
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportPreview(null)}
                    className="h-7 cursor-pointer rounded border px-3 text-xs font-medium"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text)',
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* Card 3: Danger Zone */}
      <section
        aria-labelledby="fl-danger-heading"
        className="flex flex-col gap-4 rounded-md border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-error-border)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="fl-danger-heading"
            className="text-sm font-semibold"
            style={{ color: 'var(--fl-error)' }}
          >
            Danger Zone
          </h2>
          {isFrictionLocked ? (
            <span
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--fl-warning-subtle)',
                borderColor: 'var(--fl-warning-border)',
                color: 'var(--fl-warning)',
              }}
            >
              <Lock className="h-3 w-3" aria-hidden="true" />
              Friction Lock Active
            </span>
          ) : null}
        </div>

        <div className="divide-y" style={{ borderColor: 'var(--fl-border)' }}>
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
            <div>
              <span className="block text-[13px] font-medium">
                Reset All Switches to OFF
              </span>
              <span
                className="block text-xs"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Disables all switches and visual modifiers on the active profile
                while keeping schedules, keywords, and profiles intact.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void onResetAllSwitchesOff()}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--fl-surface-low)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset All Switches to OFF
            </button>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-3 pt-4"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <div>
              <span className="block text-[13px] font-medium">
                Reset All Settings
              </span>
              <span
                className="block text-xs"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Erases all custom profiles, schedules, limits, keywords,
                whitelists, zapped selectors, and local analytics.
              </span>
            </div>
            <button
              type="button"
              onClick={openResetDialog}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-error-subtle)',
                borderColor: 'var(--fl-error-border)',
                color: 'var(--fl-error)',
              }}
            >
              Reset All Settings
            </button>
          </div>
        </div>
      </section>

      {/* Native confirmation modal for Reset All Settings */}
      <dialog
        ref={resetDialogRef}
        className="fl-dialog"
        aria-labelledby="fl-reset-dialog-title"
      >
        <div
          className="flex flex-col gap-4 rounded-lg border p-6 shadow-2xl"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
            color: 'var(--fl-text)',
          }}
        >
          <div className="flex flex-col gap-1.5">
            <h3 id="fl-reset-dialog-title" className="text-base font-semibold">
              Reset all FocusLayer settings?
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--fl-text-muted)' }}>
              This permanently restores fresh defaults across all 8 local
              storage keys. Consider exporting a JSON backup first.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeResetDialog}
              className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--fl-surface-low)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                closeResetDialog();
                void onResetAllSettings();
              }}
              className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold text-white"
              style={{ backgroundColor: 'var(--fl-error)' }}
            >
              Confirm Reset
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
