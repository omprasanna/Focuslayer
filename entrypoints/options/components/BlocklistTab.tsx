import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { BLOCKED_PAGE_PRESETS } from '../../../src/assets/blockedPagePresets.ts';
import {
  BlockedPageVisual,
  PresetArtworkSvg,
} from '../../../src/components/BlockedPageVisual.tsx';
import { Switch } from '../../../src/components/Switch.tsx';
import { sha256Hex } from '../../../src/utils/crypto.ts';
import {
  SafeHttpsImageUrlSchema,
  SafeImageDataUrlSchema,
  type AdultContentConfig,
  type BlockedPageAppearance,
  type BlockedPageImageMode,
  type BlockedPagePresetId,
  type CustomBlockEntry,
  type DomainExceptionEntry,
  type SiteAccessConfig,
  type TempSiteUnlock,
  type WhitelistOnlyModeConfig,
} from '../../../src/types/index.ts';
import {
  normalizeDomainInput,
  validateExternalRedirectUrl,
} from '../../../src/utils/domainMatcher.ts';

export interface BlocklistTabProps {
  blocklist: readonly CustomBlockEntry[];
  domainExceptions: readonly DomainExceptionEntry[];
  blockedPageAppearance: BlockedPageAppearance;
  siteAccess: SiteAccessConfig;
  whitelistOnlyMode: WhitelistOnlyModeConfig;
  adultContent: AdultContentConfig;
  frictionPinConfigured: boolean;
  incognitoAllowed?: boolean;
  tempSiteUnlocks: readonly TempSiteUnlock[];
  onSaveBlocklist: (next: CustomBlockEntry[]) => Promise<boolean>;
  onSaveDomainExceptions: (next: DomainExceptionEntry[]) => Promise<boolean>;
  onUpdateBlockedPageAppearance: (
    next: BlockedPageAppearance,
  ) => Promise<boolean>;
  onUpdateSiteAccess: (patch: {
    enabled?: boolean;
    passwordHash?: string | null;
    useFrictionPinFallback?: boolean;
    defaultUnlockMinutes?: number;
    allowedDurations?: number[];
  }) => Promise<boolean>;
  onUpdateWhitelistOnlyMode: (patch: {
    enabled?: boolean;
    allowLocalhost?: boolean;
    redirectUrl?: string | null;
  }) => Promise<boolean>;
  onUpdateAdultContentConfig: (
    patch: Partial<AdultContentConfig>,
  ) => Promise<boolean>;
  onOpenExtensionSettings?: () => Promise<void>;
  onRevokeSiteUnlock: (domain: string, pathPrefix?: string) => Promise<boolean>;
}

const IMAGE_MODE_OPTIONS: ReadonlyArray<{
  id: BlockedPageImageMode;
  label: string;
}> = [
  { id: 'preset', label: 'Built-In Artwork' },
  { id: 'random', label: 'Random Rotate' },
  { id: 'custom_upload', label: 'Upload Image' },
  { id: 'custom_url', label: 'Image URL' },
  { id: 'none', label: 'Minimal' },
];

const ALLOWED_UPLOAD_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);
const MAX_UPLOAD_DATA_URL_LENGTH = 700_000;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () =>
      reject(reader.error ?? new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

async function compressImageIfPossible(
  dataUrl: string,
  mimeType: string,
): Promise<string> {
  // Keep GIFs untouched to preserve animation; skip canvas when unavailable (e.g. happy-dom)
  if (
    mimeType === 'image/gif' ||
    typeof Image === 'undefined' ||
    typeof document === 'undefined'
  ) {
    return dataUrl;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = dataUrl;
    });
    const maxWidth = 800;
    const scale = img.width > maxWidth ? maxWidth / img.width : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL('image/webp', 0.82);
    if (
      out.startsWith('data:image/') &&
      out.length < dataUrl.length &&
      SafeImageDataUrlSchema.safeParse(out).success
    ) {
      return out;
    }
    return dataUrl;
  } catch {
    return dataUrl;
  }
}

function splitBatchEntries(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function BlocklistTab({
  blocklist,
  domainExceptions,
  blockedPageAppearance,
  siteAccess,
  whitelistOnlyMode,
  adultContent,
  frictionPinConfigured,
  incognitoAllowed = false,
  tempSiteUnlocks,
  onSaveBlocklist,
  onSaveDomainExceptions,
  onUpdateBlockedPageAppearance,
  onUpdateSiteAccess,
  onUpdateWhitelistOnlyMode,
  onUpdateAdultContentConfig,
  onOpenExtensionSettings,
  onRevokeSiteUnlock,
}: BlocklistTabProps) {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [wlRedirectInput, setWlRedirectInput] = useState(
    whitelistOnlyMode.redirectUrl ?? '',
  );
  const [wlError, setWlError] = useState<string | null>(null);
  const [adultRedirectInput, setAdultRedirectInput] = useState(
    adultContent.redirectUrl ?? '',
  );
  const [adultError, setAdultError] = useState<string | null>(null);
  const [imageUrlInput, setImageUrlInput] = useState(
    blockedPageAppearance.customImageUrl ?? '',
  );
  const [headlineInput, setHeadlineInput] = useState(
    blockedPageAppearance.customHeadline,
  );
  const [messageInput, setMessageInput] = useState(
    blockedPageAppearance.customMessage,
  );
  const [appearanceError, setAppearanceError] = useState<string | null>(null);
  const [newSitePassword, setNewSitePassword] = useState('');
  const [confirmSitePassword, setConfirmSitePassword] = useState('');
  const [siteAccessError, setSiteAccessError] = useState<string | null>(null);

  useEffect(() => {
    setWlRedirectInput(whitelistOnlyMode.redirectUrl ?? '');
  }, [whitelistOnlyMode.redirectUrl]);

  useEffect(() => {
    setAdultRedirectInput(adultContent.redirectUrl ?? '');
  }, [adultContent.redirectUrl]);

  useEffect(() => {
    setImageUrlInput(blockedPageAppearance.customImageUrl ?? '');
    setHeadlineInput(blockedPageAppearance.customHeadline);
    setMessageInput(blockedPageAppearance.customMessage);
  }, [
    blockedPageAppearance.customImageUrl,
    blockedPageAppearance.customHeadline,
    blockedPageAppearance.customMessage,
  ]);
  // Blocklist form state
  const [domainInput, setDomainInput] = useState('');
  const [redirectInput, setRedirectInput] = useState('');
  const [matchSubdomains, setMatchSubdomains] = useState(true);
  const [labelInput, setLabelInput] = useState('');
  const [blockError, setBlockError] = useState<string | null>(null);

  // Inline redirect edit state
  const [editingRedirectId, setEditingRedirectId] = useState<string | null>(
    null,
  );
  const [editingRedirectValue, setEditingRedirectValue] = useState('');
  const [editingRedirectError, setEditingRedirectError] = useState<
    string | null
  >(null);

  // Exception form state
  const [exDomainInput, setExDomainInput] = useState('');
  const [exMatchSubdomains, setExMatchSubdomains] = useState(true);
  const [exLabelInput, setExLabelInput] = useState('');
  const [exError, setExError] = useState<string | null>(null);

  const handleAddBlock = async (e: FormEvent) => {
    e.preventDefault();
    setBlockError(null);

    const rawItems = splitBatchEntries(domainInput);
    if (rawItems.length === 0) {
      setBlockError('Enter at least one domain or URL (e.g. espn.com).');
      return;
    }

    let validatedRedirect: string | null = null;
    if (redirectInput.trim()) {
      const redirectResult = validateExternalRedirectUrl(redirectInput);
      if (!redirectResult.ok) {
        setBlockError(redirectResult.error);
        return;
      }
      validatedRedirect = redirectResult.url;
    }

    const nextEntries = [...blocklist];
    const nowIso = new Date().toISOString();
    let addedCount = 0;

    for (const rawItem of rawItems) {
      const parsed = normalizeDomainInput(rawItem);
      if (!parsed.ok) {
        setBlockError(parsed.error);
        return;
      }

      const duplicate = nextEntries.some(
        (existing) =>
          existing.domain === parsed.domain &&
          (existing.pathPrefix ?? undefined) === (parsed.pathPrefix ?? undefined),
      );
      if (duplicate) continue;

      const entry: CustomBlockEntry = {
        id: crypto.randomUUID(),
        domain: parsed.domain,
        ...(parsed.pathPrefix ? { pathPrefix: parsed.pathPrefix } : {}),
        matchSubdomains,
        redirectUrl: validatedRedirect,
        ...(labelInput.trim() ? { label: labelInput.trim() } : {}),
        enabled: true,
        createdAt: nowIso,
      };
      nextEntries.push(entry);
      addedCount += 1;
    }

    if (addedCount === 0) {
      setBlockError('All entered domains are already on your blocklist.');
      return;
    }

    const saved = await onSaveBlocklist(nextEntries);
    if (saved) {
      setDomainInput('');
      setRedirectInput('');
      setLabelInput('');
    }
  };

  const handleToggleBlock = async (id: string, enabled: boolean) => {
    const next = blocklist.map((entry) =>
      entry.id === id ? { ...entry, enabled } : entry,
    );
    await onSaveBlocklist(next);
  };

  const handleDeleteBlock = async (id: string) => {
    const next = blocklist.filter((entry) => entry.id !== id);
    await onSaveBlocklist(next);
  };

  const startEditRedirect = (entry: CustomBlockEntry) => {
    setEditingRedirectId(entry.id);
    setEditingRedirectValue(entry.redirectUrl ?? '');
    setEditingRedirectError(null);
  };

  const handleSaveRedirectEdit = async (id: string) => {
    setEditingRedirectError(null);
    let nextRedirect: string | null = null;
    if (editingRedirectValue.trim()) {
      const checked = validateExternalRedirectUrl(editingRedirectValue);
      if (!checked.ok) {
        setEditingRedirectError(checked.error);
        return;
      }
      nextRedirect = checked.url;
    }
    const next = blocklist.map((entry) =>
      entry.id === id ? { ...entry, redirectUrl: nextRedirect } : entry,
    );
    const saved = await onSaveBlocklist(next);
    if (saved) {
      setEditingRedirectId(null);
      setEditingRedirectValue('');
    }
  };

  const handleAddException = async (e: FormEvent) => {
    e.preventDefault();
    setExError(null);

    const parsed = normalizeDomainInput(exDomainInput);
    if (!parsed.ok) {
      setExError(parsed.error);
      return;
    }

    const duplicate = domainExceptions.some(
      (existing) =>
        existing.domain === parsed.domain &&
        (existing.pathPrefix ?? undefined) === (parsed.pathPrefix ?? undefined),
    );
    if (duplicate) {
      setExError('That website exception already exists.');
      return;
    }

    const added: DomainExceptionEntry = {
      id: crypto.randomUUID(),
      domain: parsed.domain,
      ...(parsed.pathPrefix ? { pathPrefix: parsed.pathPrefix } : {}),
      matchSubdomains: exMatchSubdomains,
      ...(exLabelInput.trim() ? { label: exLabelInput.trim() } : {}),
      enabled: true,
      createdAt: new Date().toISOString(),
    };

    const saved = await onSaveDomainExceptions([...domainExceptions, added]);
    if (saved) {
      setExDomainInput('');
      setExLabelInput('');
    }
  };

  const handleToggleException = async (id: string, enabled: boolean) => {
    const next = domainExceptions.map((entry) =>
      entry.id === id ? { ...entry, enabled } : entry,
    );
    await onSaveDomainExceptions(next);
  };

  const handleDeleteException = async (id: string) => {
    const next = domainExceptions.filter((entry) => entry.id !== id);
    await onSaveDomainExceptions(next);
  };

  const handleModeChange = async (mode: BlockedPageImageMode) => {
    setAppearanceError(null);
    await onUpdateBlockedPageAppearance({ ...blockedPageAppearance, mode });
  };

  const handleSelectPreset = async (presetId: BlockedPagePresetId) => {
    setAppearanceError(null);
    await onUpdateBlockedPageAppearance({
      ...blockedPageAppearance,
      mode: 'preset',
      presetId,
    });
  };

  const handleImageFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAppearanceError(null);

    const mime = file.type.toLowerCase();
    if (!ALLOWED_UPLOAD_TYPES.has(mime)) {
      setAppearanceError(
        'Only PNG, JPEG, WebP, and GIF images are supported (SVG is blocked for security).',
      );
      return;
    }

    try {
      const rawDataUrl = await readFileAsDataUrl(file);
      const dataUrl = await compressImageIfPossible(rawDataUrl, mime);
      if (dataUrl.length > MAX_UPLOAD_DATA_URL_LENGTH) {
        setAppearanceError('Image is too large. Please choose an image under 512 KB.');
        return;
      }
      const checked = SafeImageDataUrlSchema.safeParse(dataUrl);
      if (!checked.success) {
        setAppearanceError(
          checked.error.issues[0]?.message ?? 'Invalid image data.',
        );
        return;
      }
      await onUpdateBlockedPageAppearance({
        ...blockedPageAppearance,
        mode: 'custom_upload',
        customImageDataUrl: checked.data,
      });
    } catch (err) {
      setAppearanceError(
        err instanceof Error ? err.message : 'Failed to load image file.',
      );
    }
  };

  const handleApplyImageUrl = async () => {
    setAppearanceError(null);
    const trimmed = imageUrlInput.trim();
    if (!trimmed) {
      setAppearanceError('Enter an https:// image URL.');
      return;
    }
    const checked = SafeHttpsImageUrlSchema.safeParse(trimmed);
    if (!checked.success) {
      setAppearanceError(
        checked.error.issues[0]?.message ?? 'Expected an https:// image URL.',
      );
      return;
    }
    await onUpdateBlockedPageAppearance({
      ...blockedPageAppearance,
      mode: 'custom_url',
      customImageUrl: checked.data,
    });
  };

  const handleSaveCustomText = async () => {
    setAppearanceError(null);
    await onUpdateBlockedPageAppearance({
      ...blockedPageAppearance,
      customHeadline: headlineInput.trim().slice(0, 120),
      customMessage: messageInput.trim().slice(0, 240),
    });
  };

  const handleSaveSitePassword = async (e: FormEvent) => {
    e.preventDefault();
    setSiteAccessError(null);
    if (newSitePassword.length < 4) {
      setSiteAccessError('Password must be at least 4 characters long.');
      return;
    }
    if (newSitePassword !== confirmSitePassword) {
      setSiteAccessError('Passwords do not match.');
      return;
    }
    const passwordHash = await sha256Hex(newSitePassword);
    const ok = await onUpdateSiteAccess({ passwordHash });
    if (ok) {
      setNewSitePassword('');
      setConfirmSitePassword('');
    }
  };

  const handleSaveWhitelistRedirect = async () => {
    setWlError(null);
    const trimmed = wlRedirectInput.trim();
    if (!trimmed) {
      await onUpdateWhitelistOnlyMode({ redirectUrl: null });
      return;
    }
    const checked = validateExternalRedirectUrl(trimmed);
    if (!checked.ok) {
      setWlError(checked.error);
      return;
    }
    await onUpdateWhitelistOnlyMode({ redirectUrl: checked.url });
  };

  const handleSaveAdultRedirect = async () => {
    setAdultError(null);
    const trimmed = adultRedirectInput.trim();
    if (!trimmed) {
      await onUpdateAdultContentConfig({ redirectUrl: null });
      return;
    }
    const checked = validateExternalRedirectUrl(trimmed);
    if (!checked.ok) {
      setAdultError(checked.error);
      return;
    }
    await onUpdateAdultContentConfig({ redirectUrl: checked.url });
  };

  const activeExceptionCount = domainExceptions.filter((e) => e.enabled).length;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold tracking-tight">
          Blocklist & Redirects
        </h1>
        <p className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
          Block arbitrary websites browser-wide using MV3 network rules, redirect
          them to any external <code>https://</code> URL, and add domain or path
          exceptions that always bypass blocks.
        </p>
      </header>

      {/* Section 0: Whitelist-Only Browsing Mode */}
      <section
        aria-labelledby="fl-whitelist-only-heading"
        className="overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: whitelistOnlyMode.enabled
            ? 'var(--fl-accent-border)'
            : 'var(--fl-border)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{
            backgroundColor: whitelistOnlyMode.enabled
              ? 'var(--fl-accent-subtle)'
              : 'var(--fl-surface-low)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <ShieldCheck
              className="h-4 w-4"
              style={{
                color: whitelistOnlyMode.enabled
                  ? 'var(--fl-accent)'
                  : 'var(--fl-text-muted)',
              }}
              aria-hidden="true"
            />
            <h2
              id="fl-whitelist-only-heading"
              className="text-sm font-semibold"
            >
              Whitelist-Only Browsing Mode
            </h2>
            <span
              className="tabular-nums rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-medium"
              style={
                whitelistOnlyMode.enabled
                  ? {
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-accent-border)',
                      color: 'var(--fl-accent)',
                    }
                  : {
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-muted)',
                    }
              }
            >
              {whitelistOnlyMode.enabled
                ? `ON · ${activeExceptionCount} allowed`
                : 'OFF'}
            </span>
          </div>
          <Switch
            checked={whitelistOnlyMode.enabled}
            aria-label="Enable Whitelist-Only Browsing Mode"
            onChange={(next) =>
              void onUpdateWhitelistOnlyMode({ enabled: next })
            }
          />
        </div>

        <div className="flex flex-col gap-3 p-4">
          <p className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
            Block the entire web except websites in your{' '}
            <strong style={{ color: 'var(--fl-text-secondary)' }}>
              Website Exceptions
            </strong>{' '}
            list and active temporary unlocks. Browser internal pages and
            FocusLayer settings are always accessible.
          </p>

          {whitelistOnlyMode.enabled && activeExceptionCount === 0 ? (
            <div
              role="status"
              data-fl-whitelist-zero-warning="true"
              className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-warning-subtle)',
                borderColor: 'var(--fl-warning-border)',
                color: 'var(--fl-warning)',
              }}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                No Website Exceptions are currently enabled — nearly all{' '}
                <code>http://</code> and <code>https://</code> websites will be
                blocked until you add exceptions below.
              </span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <span>Allow localhost &amp; local dev servers (localhost, 127.0.0.1, ::1)</span>
            <Switch
              checked={whitelistOnlyMode.allowLocalhost}
              aria-label="Allow localhost and local dev servers"
              onChange={(next) =>
                void onUpdateWhitelistOnlyMode({ allowLocalhost: next })
              }
            />
          </div>

          <div
            className="flex flex-col gap-1.5 border-t pt-3"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <label
              htmlFor="fl-whitelist-redirect-url"
              className="text-xs font-medium"
            >
              Redirect non-whitelisted sites to URL (optional)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="fl-whitelist-redirect-url"
                type="text"
                name="whitelistRedirectUrl"
                value={wlRedirectInput}
                onChange={(e) => setWlRedirectInput(e.target.value)}
                placeholder="Leave blank for FocusLayer Blocked Page, or https://..."
                aria-label="Whitelist-Only redirect URL"
                className="h-8 min-w-[220px] flex-1 rounded-md border px-2.5 font-mono text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleSaveWhitelistRedirect()}
                className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--fl-segment-active-bg)',
                  color: 'var(--fl-segment-active-text)',
                }}
              >
                Save Redirect
              </button>
              {whitelistOnlyMode.redirectUrl ? (
                <button
                  type="button"
                  onClick={() => {
                    setWlError(null);
                    setWlRedirectInput('');
                    void onUpdateWhitelistOnlyMode({ redirectUrl: null });
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  Clear
                </button>
              ) : null}
            </div>
            {wlError ? (
              <p
                role="alert"
                className="rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-danger-subtle)',
                  borderColor: 'var(--fl-danger-border)',
                  color: 'var(--fl-danger)',
                }}
              >
                {wlError}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {/* Section 0b: Adult Content Blocking */}
      <section
        aria-labelledby="fl-adult-content-heading"
        data-fl-adult-content-section="true"
        className="overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: adultContent.enabled
            ? 'var(--fl-danger-border)'
            : 'var(--fl-border)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{
            backgroundColor: adultContent.enabled
              ? 'var(--fl-danger-subtle)'
              : 'var(--fl-surface-low)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <ShieldAlert
              className="h-4 w-4"
              style={{
                color: adultContent.enabled
                  ? 'var(--fl-danger)'
                  : 'var(--fl-text-muted)',
              }}
              aria-hidden="true"
            />
            <h2
              id="fl-adult-content-heading"
              className="text-sm font-semibold"
            >
              Adult Content Blocking
            </h2>
            <span
              className="rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-medium"
              style={
                adultContent.enabled
                  ? {
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-danger-border)',
                      color: 'var(--fl-danger)',
                    }
                  : {
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-muted)',
                    }
              }
            >
              {adultContent.enabled ? 'ON · 100+ domains' : 'OFF'}
            </span>
          </div>
          <Switch
            checked={adultContent.enabled}
            aria-label="Enable Adult Content Blocking"
            onChange={(next) =>
              void onUpdateAdultContentConfig({ enabled: next })
            }
          />
        </div>

        <div className="flex flex-col gap-3 p-4 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span>Block built-in adult/NSFW domain list</span>
            <Switch
              checked={adultContent.blockAdultDomains}
              aria-label="Block built-in adult domain list"
              onChange={(next) =>
                void onUpdateAdultContentConfig({ blockAdultDomains: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span>Block dedicated adult TLDs (.xxx, .porn, .sex, .adult)</span>
            <Switch
              checked={adultContent.blockAdultTlds}
              aria-label="Block dedicated adult TLDs"
              onChange={(next) =>
                void onUpdateAdultContentConfig({ blockAdultTlds: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span>Block explicit NSFW URL keywords</span>
            <Switch
              checked={adultContent.blockExplicitKeywords}
              aria-label="Block explicit URL keywords"
              onChange={(next) =>
                void onUpdateAdultContentConfig({ blockExplicitKeywords: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <span>
                Smart Page Content &amp; RTA Detection (blocks unlisted adult
                sites automatically)
              </span>
              <span style={{ color: 'var(--fl-text-muted)' }}>
                Locally checks RTA meta tags, age gates, page titles, and
                headings — zero external API calls.
              </span>
            </div>
            <Switch
              checked={adultContent.scanPageContent !== false}
              aria-label="Enable smart adult page content detection"
              onChange={(next) =>
                void onUpdateAdultContentConfig({ scanPageContent: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span>
              Enforce SafeSearch (Google, Bing, DuckDuckGo, Yahoo, Yandex)
            </span>
            <Switch
              checked={adultContent.enforceSafeSearch}
              aria-label="Enforce SafeSearch on search engines"
              onChange={(next) =>
                void onUpdateAdultContentConfig({ enforceSafeSearch: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span>Allow Website Exceptions to override adult filter</span>
            <Switch
              checked={adultContent.allowExceptions}
              aria-label="Allow Website Exceptions to override adult filter"
              onChange={(next) =>
                void onUpdateAdultContentConfig({ allowExceptions: next })
              }
            />
          </div>

          <div
            className="flex flex-col gap-2 border-t pt-3"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">
                  Disable Incognito / Private Mode (auto-close Incognito windows)
                </span>
                <span style={{ color: 'var(--fl-text-muted)' }}>
                  Automatically closes Incognito/Private windows while Adult Content Blocking is active.
                </span>
              </div>
              <Switch
                checked={adultContent.blockIncognito === true}
                aria-label="Disable Incognito mode"
                onChange={(next) =>
                  void onUpdateAdultContentConfig({ blockIncognito: next })
                }
              />
            </div>

            {adultContent.blockIncognito ? (
              incognitoAllowed ? (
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
              ) : (
                <div
                  data-fl-incognito-warning="true"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11.5px]"
                  style={{
                    backgroundColor: 'var(--fl-warning-subtle)',
                    borderColor: 'var(--fl-warning-border)',
                    color: 'var(--fl-warning)',
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <AlertTriangle
                      className="h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      Enable <strong>&ldquo;Allow in Incognito&rdquo;</strong>{' '}
                      in your browser&apos;s extension settings so FocusLayer
                      can detect and close private windows.
                    </span>
                  </div>
                  {onOpenExtensionSettings ? (
                    <button
                      type="button"
                      onClick={() => void onOpenExtensionSettings()}
                      className="h-7 shrink-0 cursor-pointer rounded border px-2.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: 'var(--fl-warning-border)',
                        color: 'var(--fl-warning)',
                      }}
                    >
                      Open Extension Settings
                    </button>
                  ) : null}
                </div>
              )
            ) : null}
          </div>

          <div
            className="flex flex-col gap-1.5 border-t pt-3"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <label
              htmlFor="fl-adult-redirect-url"
              className="text-xs font-medium"
            >
              Redirect blocked adult sites to URL (optional)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="fl-adult-redirect-url"
                type="text"
                name="adultRedirectUrl"
                value={adultRedirectInput}
                onChange={(e) => setAdultRedirectInput(e.target.value)}
                placeholder="Leave blank for FocusLayer Blocked Page, or https://..."
                aria-label="Adult content redirect URL"
                className="h-8 min-w-[220px] flex-1 rounded-md border px-2.5 font-mono text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleSaveAdultRedirect()}
                className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--fl-segment-active-bg)',
                  color: 'var(--fl-segment-active-text)',
                }}
              >
                Save Adult Redirect
              </button>
              {adultContent.redirectUrl ? (
                <button
                  type="button"
                  onClick={() => {
                    setAdultError(null);
                    setAdultRedirectInput('');
                    void onUpdateAdultContentConfig({ redirectUrl: null });
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  Clear
                </button>
              ) : null}
            </div>
            {adultError ? (
              <p
                role="alert"
                className="rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-danger-subtle)',
                  borderColor: 'var(--fl-danger-border)',
                  color: 'var(--fl-danger)',
                }}
              >
                {adultError}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {/* Section 1: Custom Website Blocklist */}
      <section
        aria-labelledby="fl-blocklist-section-heading"
        className="overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{
            backgroundColor: 'var(--fl-surface-low)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <ShieldBan
              className="h-4 w-4"
              style={{ color: 'var(--fl-danger)' }}
              aria-hidden="true"
            />
            <h2
              id="fl-blocklist-section-heading"
              className="text-sm font-semibold"
            >
              Custom Website Blocklist
            </h2>
          </div>
          <span
            className="tabular-nums rounded border px-1.5 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            {blocklist.filter((e) => e.enabled).length}/{blocklist.length} active
          </span>
        </div>

        <form
          onSubmit={(e) => void handleAddBlock(e)}
          className="flex flex-col gap-3 border-b p-4"
          style={{ borderColor: 'var(--fl-border)' }}
        >
          <div className="grid gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">
                Domain or URL (comma or newline separated)
              </span>
              <input
                type="text"
                name="blockDomain"
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                placeholder="espn.com, news.ycombinator.com/newest"
                className="h-9 rounded-md border px-3 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">
                External Redirect URL (optional)
              </span>
              <input
                type="text"
                name="blockRedirect"
                value={redirectInput}
                onChange={(e) => setRedirectInput(e.target.value)}
                placeholder="https://en.wikipedia.org/wiki/Special:Random"
                className="h-9 rounded-md border px-3 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={matchSubdomains}
                  onChange={(e) => setMatchSubdomains(e.target.checked)}
                />
                <span>Include subdomains (*.domain)</span>
              </label>

              <input
                type="text"
                name="blockLabel"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="Optional label (e.g. Sports)"
                aria-label="Block rule label"
                className="h-8 w-52 rounded-md border px-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </div>

            <button
              type="submit"
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-segment-active-bg)',
                color: 'var(--fl-segment-active-text)',
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add to Blocklist
            </button>
          </div>

          {blockError ? (
            <p
              role="alert"
              className="rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-danger-subtle)',
                borderColor: 'var(--fl-danger-border)',
                color: 'var(--fl-danger)',
              }}
            >
              {blockError}
            </p>
          ) : null}
        </form>

        {blocklist.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center gap-1.5 px-4 py-8 text-center text-xs"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            <Globe className="h-5 w-5 opacity-60" aria-hidden="true" />
            <p>No custom blocked websites yet.</p>
          </div>
        ) : (
          <ul
            className="divide-y"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            {blocklist.map((entry) => {
              const targetDisplay = entry.pathPrefix
                ? `${entry.domain}${entry.pathPrefix}`
                : entry.domain;
              const isEditing = editingRedirectId === entry.id;
              return (
                <li
                  key={entry.id}
                  className="flex flex-col gap-2 px-4 py-3"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[13px] font-medium">
                          {targetDisplay}
                        </span>
                        <span
                          className="rounded border px-1.5 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: 'var(--fl-surface-elevated)',
                            borderColor: 'var(--fl-border)',
                            color: 'var(--fl-text-muted)',
                          }}
                        >
                          {entry.matchSubdomains ? '+ subdomains' : 'exact host'}
                        </span>
                        {entry.label ? (
                          <span
                            className="rounded px-1.5 py-0.5 text-[10.5px]"
                            style={{
                              backgroundColor: 'var(--fl-surface-elevated)',
                              color: 'var(--fl-text-secondary)',
                            }}
                          >
                            {entry.label}
                          </span>
                        ) : null}
                      </div>
                      <div
                        className="mt-1 flex items-center gap-1.5 text-[11px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                        {entry.redirectUrl ? (
                          <span className="truncate font-mono">
                            {entry.redirectUrl}
                          </span>
                        ) : (
                          <span>FocusLayer Blocked Page</span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Edit redirect for ${targetDisplay}`}
                        onClick={() => startEditRedirect(entry)}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded border px-2 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-muted)',
                        }}
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        Redirect
                      </button>
                      <Switch
                        checked={entry.enabled}
                        aria-label={`Toggle block for ${targetDisplay}`}
                        onChange={(next) => void handleToggleBlock(entry.id, next)}
                      />
                      <button
                        type="button"
                        aria-label={`Delete block for ${targetDisplay}`}
                        onClick={() => void handleDeleteBlock(entry.id)}
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-muted)',
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={editingRedirectValue}
                        onChange={(e) => setEditingRedirectValue(e.target.value)}
                        placeholder="Leave blank for Blocked Page, or enter https://..."
                        aria-label={`Redirect URL for ${targetDisplay}`}
                        className="h-8 min-w-[220px] flex-1 rounded-md border px-2.5 font-mono text-xs"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveRedirectEdit(entry.id)}
                        className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
                        style={{
                          backgroundColor: 'var(--fl-segment-active-bg)',
                          color: 'var(--fl-segment-active-text)',
                        }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        aria-label="Cancel redirect edit"
                        onClick={() => setEditingRedirectId(null)}
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-muted)',
                        }}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      {editingRedirectError ? (
                        <p
                          role="alert"
                          className="w-full text-xs"
                          style={{ color: 'var(--fl-danger)' }}
                        >
                          {editingRedirectError}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Section 2: Website Exceptions */}
      <section
        aria-labelledby="fl-exceptions-section-heading"
        className="overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{
            backgroundColor: 'var(--fl-surface-low)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <ShieldCheck
              className="h-4 w-4"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <h2
              id="fl-exceptions-section-heading"
              className="text-sm font-semibold"
            >
              Website Exceptions (Always Allow)
            </h2>
          </div>
          <span
            className="tabular-nums rounded border px-1.5 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            {domainExceptions.filter((e) => e.enabled).length} active
          </span>
        </div>

        <form
          onSubmit={(e) => void handleAddException(e)}
          className="flex flex-col gap-3 border-b p-4"
          style={{ borderColor: 'var(--fl-border)' }}
        >
          <div className="grid gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Exception Domain or Path</span>
              <input
                type="text"
                name="exceptionDomain"
                value={exDomainInput}
                onChange={(e) => setExDomainInput(e.target.value)}
                placeholder="docs.espn.com or espn.com/scores"
                className="h-9 rounded-md border px-3 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Label (optional)</span>
              <input
                type="text"
                name="exceptionLabel"
                value={exLabelInput}
                onChange={(e) => setExLabelInput(e.target.value)}
                placeholder="Work docs"
                className="h-9 rounded-md border px-3 text-[13px]"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={exMatchSubdomains}
                onChange={(e) => setExMatchSubdomains(e.target.checked)}
              />
              <span>Include subdomains (*.domain)</span>
            </label>

            <button
              type="submit"
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-segment-active-bg)',
                color: 'var(--fl-segment-active-text)',
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Exception
            </button>
          </div>

          {exError ? (
            <p
              role="alert"
              className="rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-danger-subtle)',
                borderColor: 'var(--fl-danger-border)',
                color: 'var(--fl-danger)',
              }}
            >
              {exError}
            </p>
          ) : null}
        </form>

        {domainExceptions.length === 0 ? (
          <p
            className="px-4 py-6 text-center text-xs"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            No website exceptions configured. Exceptions override blocked rules
            at higher priority.
          </p>
        ) : (
          <ul
            className="divide-y"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            {domainExceptions.map((entry) => {
              const targetDisplay = entry.pathPrefix
                ? `${entry.domain}${entry.pathPrefix}`
                : entry.domain;
              return (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[13px] font-medium">
                        {targetDisplay}
                      </span>
                      <span
                        className="rounded border px-1.5 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-muted)',
                        }}
                      >
                        {entry.matchSubdomains ? '+ subdomains' : 'exact host'}
                      </span>
                      {entry.label ? (
                        <span
                          className="text-xs"
                          style={{ color: 'var(--fl-text-muted)' }}
                        >
                          {entry.label}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Switch
                      checked={entry.enabled}
                      aria-label={`Toggle exception for ${targetDisplay}`}
                      onChange={(next) =>
                        void handleToggleException(entry.id, next)
                      }
                    />
                    <button
                      type="button"
                      aria-label={`Delete exception for ${targetDisplay}`}
                      onClick={() => void handleDeleteException(entry.id)}
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border"
                      style={{
                        backgroundColor: 'var(--fl-surface-elevated)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Section 3: Blocked-Page Images & Appearance */}
      <section
        aria-labelledby="fl-blocked-appearance-heading"
        className="overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{
            backgroundColor: 'var(--fl-surface-low)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <ImageIcon
              className="h-4 w-4"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <h2
              id="fl-blocked-appearance-heading"
              className="text-sm font-semibold"
            >
              Blocked-Page Images &amp; Appearance
            </h2>
          </div>
          <span
            className="rounded border px-1.5 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            {blockedPageAppearance.mode}
          </span>
        </div>

        <div className="grid gap-5 p-4 lg:grid-cols-[1fr_280px]">
          <div className="flex flex-col gap-4">
            {/* Mode selector */}
            <div
              role="group"
              aria-label="Blocked-page image mode"
              className="flex flex-wrap gap-1.5"
            >
              {IMAGE_MODE_OPTIONS.map((opt) => {
                const selected = blockedPageAppearance.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => void handleModeChange(opt.id)}
                    className="h-8 cursor-pointer rounded-md border px-2.5 text-xs font-medium transition-colors"
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--fl-segment-active-bg)',
                            borderColor: 'var(--fl-segment-active-bg)',
                            color: 'var(--fl-segment-active-text)',
                          }
                        : {
                            backgroundColor: 'var(--fl-surface-elevated)',
                            borderColor: 'var(--fl-border)',
                            color: 'var(--fl-text-muted)',
                          }
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Built-in artwork gallery */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {BLOCKED_PAGE_PRESETS.map((preset) => {
                const active =
                  blockedPageAppearance.presetId === preset.id &&
                  blockedPageAppearance.mode === 'preset';
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    data-fl-preset-card={preset.id}
                    onClick={() => void handleSelectPreset(preset.id)}
                    className="flex cursor-pointer flex-col overflow-hidden rounded-lg border text-left transition-colors"
                    style={{
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: active
                        ? 'var(--fl-accent)'
                        : 'var(--fl-border)',
                    }}
                  >
                    <div className="aspect-[16/8] w-full overflow-hidden">
                      <PresetArtworkSvg
                        presetId={preset.id}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="px-2 py-1.5">
                      <span className="block truncate text-[11px] font-semibold">
                        {preset.title}
                      </span>
                      <span
                        className="block truncate text-[10px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        {preset.tagline}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Upload custom image */}
            <div
              className="flex flex-wrap items-center gap-2 border-t pt-3"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                aria-label="Upload custom blocked-page image"
                onChange={(e) => void handleImageFileChange(e)}
              />
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-secondary)',
                }}
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Upload Image (PNG/JPG/WebP/GIF, max 512 KB)
              </button>
              {blockedPageAppearance.customImageDataUrl ? (
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateBlockedPageAppearance({
                      ...blockedPageAppearance,
                      customImageDataUrl: null,
                      mode:
                        blockedPageAppearance.mode === 'custom_upload'
                          ? 'preset'
                          : blockedPageAppearance.mode,
                    })
                  }
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }}
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  Remove upload
                </button>
              ) : null}
            </div>

            {/* External https:// image URL */}
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  name="blockedImageUrl"
                  value={imageUrlInput}
                  onChange={(e) => setImageUrlInput(e.target.value)}
                  placeholder="https://example.com/focus-reminder.jpg"
                  aria-label="Custom blocked-page image URL"
                  className="h-8 min-w-[220px] flex-1 rounded-md border px-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleApplyImageUrl()}
                  className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-secondary)',
                  }}
                >
                  Apply URL
                </button>
                {blockedPageAppearance.customImageUrl ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAppearanceError(null);
                      setImageUrlInput('');
                      void onUpdateBlockedPageAppearance({
                        ...blockedPageAppearance,
                        customImageUrl: null,
                        mode:
                          blockedPageAppearance.mode === 'custom_url'
                            ? 'preset'
                            : blockedPageAppearance.mode,
                      });
                    }}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-muted)',
                    }}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    Remove URL
                  </button>
                ) : null}
              </div>
              <p className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
                External https:// image URLs are fetched directly by your browser
                from the host you enter and automatically fall back to built-in
                artwork if blocked by a site&apos;s CSP.
              </p>
            </div>

            {/* Custom headline & message */}
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                name="blockedHeadline"
                maxLength={120}
                value={headlineInput}
                onChange={(e) => setHeadlineInput(e.target.value)}
                placeholder="Custom headline (optional)"
                aria-label="Custom blocked-page headline"
                className="h-8 rounded-md border px-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
              <input
                type="text"
                name="blockedMessage"
                maxLength={240}
                value={messageInput}
                onChange={(e) => setMessageInput(e.target.value)}
                placeholder="Custom message (optional)"
                aria-label="Custom blocked-page message"
                className="h-8 rounded-md border px-2.5 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </div>
            <div>
              <button
                type="button"
                onClick={() => void handleSaveCustomText()}
                className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--fl-segment-active-bg)',
                  color: 'var(--fl-segment-active-text)',
                }}
              >
                Save Text
              </button>
            </div>

            {/* Surface toggles */}
            <div
              className="flex flex-col gap-2.5 border-t pt-3"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex items-center justify-between gap-3 text-xs">
                <span>Show artwork on Daily Site Limit screen</span>
                <Switch
                  checked={blockedPageAppearance.showOnDailyLimit}
                  aria-label="Show artwork on Daily Site Limit screen"
                  onChange={(next) =>
                    void onUpdateBlockedPageAppearance({
                      ...blockedPageAppearance,
                      showOnDailyLimit: next,
                    })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-3 text-xs">
                <span>
                  Show artwork on &ldquo;Block Entire Website&rdquo; (instead of
                  blank white screen)
                </span>
                <Switch
                  checked={blockedPageAppearance.showOnFullSiteBlock}
                  aria-label="Show artwork on Block Entire Website"
                  onChange={(next) =>
                    void onUpdateBlockedPageAppearance({
                      ...blockedPageAppearance,
                      showOnFullSiteBlock: next,
                    })
                  }
                />
              </div>
            </div>

            {appearanceError ? (
              <p
                role="alert"
                className="rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-danger-subtle)',
                  borderColor: 'var(--fl-danger-border)',
                  color: 'var(--fl-danger)',
                }}
              >
                {appearanceError}
              </p>
            ) : null}
          </div>

          {/* Live preview pane */}
          <div className="flex flex-col gap-2">
            <span
              className="text-xs font-medium"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Live Preview
            </span>
            <div
              className="rounded-lg border p-3"
              style={{
                backgroundColor: 'var(--fl-surface-low)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <p className="mb-2 truncate text-sm font-semibold">
                {headlineInput.trim() || 'Website Blocked'}
              </p>
              <BlockedPageVisual
                appearance={{
                  ...blockedPageAppearance,
                  customHeadline: headlineInput,
                  customMessage: messageInput,
                }}
                compact
                seed={0}
              />
              {blockedPageAppearance.mode === 'none' ? (
                <p
                  className="py-4 text-center text-xs"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  Minimal mode — text only, no artwork.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Password-Protected Website Access */}
      <section
        aria-labelledby="fl-site-access-heading"
        className="overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{
            backgroundColor: 'var(--fl-surface-low)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <KeyRound
              className="h-4 w-4"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <h2
              id="fl-site-access-heading"
              className="text-sm font-semibold"
            >
              Password-Protected Website Access
            </h2>
          </div>
          <Switch
            checked={siteAccess.enabled}
            aria-label="Enable On-Page Password Gate"
            onChange={(next) => void onUpdateSiteAccess({ enabled: next })}
          />
        </div>

        <div className="flex flex-col gap-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
              Require a password or PIN right on blocked websites to grant a
              timed temporary unlock. Auto re-locks when time expires.
            </p>
            <span
              className="rounded border px-2 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color:
                  siteAccess.passwordHash ||
                  (siteAccess.useFrictionPinFallback && frictionPinConfigured)
                    ? 'var(--fl-accent)'
                    : 'var(--fl-warning)',
              }}
            >
              {siteAccess.passwordHash
                ? 'Dedicated password set'
                : siteAccess.useFrictionPinFallback && frictionPinConfigured
                  ? 'Using Friction Lock PIN'
                  : 'Set a password or Friction Lock PIN'}
            </span>
          </div>

          <form
            onSubmit={(e) => void handleSaveSitePassword(e)}
            className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
          >
            <input
              type="password"
              name="newSitePassword"
              value={newSitePassword}
              onChange={(e) => setNewSitePassword(e.target.value)}
              placeholder="New site-access password (min 4 chars)"
              aria-label="New site-access password"
              className="h-8 rounded-md border px-2.5 text-xs"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            />
            <input
              type="password"
              name="confirmSitePassword"
              value={confirmSitePassword}
              onChange={(e) => setConfirmSitePassword(e.target.value)}
              placeholder="Confirm password"
              aria-label="Confirm site-access password"
              className="h-8 rounded-md border px-2.5 text-xs"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            />
            <button
              type="submit"
              className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-segment-active-bg)',
                color: 'var(--fl-segment-active-text)',
              }}
            >
              Save Password
            </button>
          </form>

          {siteAccess.passwordHash ? (
            <div>
              <button
                type="button"
                onClick={() => void onUpdateSiteAccess({ passwordHash: null })}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded border px-2 text-[11px]"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text-muted)',
                }}
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                Remove dedicated password
              </button>
            </div>
          ) : null}

          {siteAccessError ? (
            <p
              role="alert"
              className="rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-danger-subtle)',
                borderColor: 'var(--fl-danger-border)',
                color: 'var(--fl-danger)',
              }}
            >
              {siteAccessError}
            </p>
          ) : null}

          <div
            className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <span className="text-xs">
              Use Friction Lock PIN as fallback when no dedicated password is set
            </span>
            <Switch
              checked={siteAccess.useFrictionPinFallback}
              aria-label="Use Friction Lock PIN as fallback"
              onChange={(next) =>
                void onUpdateSiteAccess({ useFrictionPinFallback: next })
              }
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs">Default temporary unlock duration</span>
            <div className="flex items-center gap-1.5">
              {[5, 15, 30, 60].map((mins) => {
                const selected = siteAccess.defaultUnlockMinutes === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={selected}
                    onClick={() =>
                      void onUpdateSiteAccess({ defaultUnlockMinutes: mins })
                    }
                    className="h-7 cursor-pointer rounded border px-2.5 font-mono text-[11px] font-medium"
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--fl-segment-active-bg)',
                            borderColor: 'var(--fl-segment-active-bg)',
                            color: 'var(--fl-segment-active-text)',
                          }
                        : {
                            backgroundColor: 'var(--fl-surface-elevated)',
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
          </div>

          {tempSiteUnlocks.length > 0 ? (
            <div
              className="flex flex-col gap-2 border-t pt-3"
              style={{ borderColor: 'var(--fl-border)' }}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Active Temporary Unlocks</span>
              </div>
              <ul className="divide-y rounded-md border" style={{ borderColor: 'var(--fl-border)' }}>
                {tempSiteUnlocks.map((unlock) => {
                  const target = unlock.pathPrefix
                    ? `${unlock.domain}${unlock.pathPrefix}`
                    : unlock.domain;
                  const minsLeft = Math.max(
                    1,
                    Math.ceil((unlock.expiresAt - Date.now()) / 60_000),
                  );
                  return (
                    <li
                      key={target}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                      style={{ borderColor: 'var(--fl-border)' }}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-mono font-medium">
                          {target}
                        </span>
                        <span
                          className="shrink-0 text-[11px]"
                          style={{ color: 'var(--fl-text-muted)' }}
                        >
                          {minsLeft}m left
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void onRevokeSiteUnlock(
                            unlock.domain,
                            unlock.pathPrefix,
                          )
                        }
                        className="h-7 shrink-0 cursor-pointer rounded border px-2.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-secondary)',
                        }}
                      >
                        Re-lock Now
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
