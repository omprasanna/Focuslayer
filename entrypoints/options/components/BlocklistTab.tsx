import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Globe,
  Pencil,
  Plus,
  ShieldBan,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { Switch } from '../../../src/components/Switch.tsx';
import type {
  CustomBlockEntry,
  DomainExceptionEntry,
} from '../../../src/types/index.ts';
import {
  normalizeDomainInput,
  validateExternalRedirectUrl,
} from '../../../src/utils/domainMatcher.ts';

export interface BlocklistTabProps {
  blocklist: readonly CustomBlockEntry[];
  domainExceptions: readonly DomainExceptionEntry[];
  onSaveBlocklist: (next: CustomBlockEntry[]) => Promise<boolean>;
  onSaveDomainExceptions: (next: DomainExceptionEntry[]) => Promise<boolean>;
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
  onSaveBlocklist,
  onSaveDomainExceptions,
}: BlocklistTabProps) {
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
    </div>
  );
}
