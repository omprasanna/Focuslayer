import {
  resolveWebmailProvider,
  type EmailAnalysisInput,
  type EmailLinkSample,
} from './emailSecurity.ts';

const MAX_BODY_CHARS = 4_000;
const MAX_LINKS = 40;
const MAX_ATTACHMENTS = 20;

function collectLinks(container: Element | null): EmailLinkSample[] {
  if (!container) return [];
  const anchors = container.querySelectorAll('a[href]');
  const links: EmailLinkSample[] = [];
  for (let i = 0; i < anchors.length && links.length < MAX_LINKS; i += 1) {
    const a = anchors[i];
    const href = a?.getAttribute('href')?.trim() ?? '';
    if (!href || !/^https?:\/\//i.test(href)) continue;
    const visibleText = (a?.textContent ?? '').trim().slice(0, 160);
    links.push({ href, visibleText });
  }
  return links;
}

function collectAttachments(root: ParentNode, selectors: readonly string[]): string[] {
  const names = new Set<string>();
  for (const selector of selectors) {
    const nodes = root.querySelectorAll(selector);
    for (let i = 0; i < nodes.length && names.size < MAX_ATTACHMENTS; i += 1) {
      const node = nodes[i];
      const text = (
        node?.getAttribute('download') ??
        node?.getAttribute('title') ??
        node?.getAttribute('aria-label') ??
        node?.textContent ??
        ''
      )
        .trim()
        .slice(0, 120);
      if (text && /\.[a-z0-9]{2,5}$/i.test(text)) {
        names.add(text);
      }
    }
  }
  return [...names];
}

function extractAddressFromText(raw: string): { name: string; email: string } {
  const trimmed = raw.trim();
  const angleMatch = /^([^<]*)<([^>]+@[^>]+)>/.exec(trimmed);
  if (angleMatch) {
    return {
      name: (angleMatch[1] ?? '').trim().replace(/^["']|["']$/g, ''),
      email: (angleMatch[2] ?? '').trim(),
    };
  }
  const emailMatch = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.exec(trimmed);
  return {
    name: emailMatch
      ? trimmed.replace(emailMatch[0], '').trim().replace(/[<>"]/g, '')
      : trimmed,
    email: emailMatch ? emailMatch[0] : '',
  };
}

/**
 * Extracts structured metadata from an opened email message across Gmail,
 * Outlook Web, Yahoo Mail, Proton Mail, and Zoho Mail. Returns `null` when no
 * individual message is currently open (e.g., inbox list view).
 */
export function extractOpenedEmailFromDom(
  doc: Document,
  hostname: string,
): EmailAnalysisInput | null {
  const provider = resolveWebmailProvider(hostname);
  if (!provider) return null;

  if (provider === 'gmail') {
    const bodies = doc.querySelectorAll('.a3s.aiL, [data-message-id] .a3s');
    const bodyEl = bodies.length > 0 ? bodies[bodies.length - 1]! : null;
    const msgContainer = bodyEl?.closest('[data-message-id], .adn, .gs') ?? null;
    const subjectEl = doc.querySelector('h2.hP');
    const senderEl =
      msgContainer?.querySelector('span.gD[email], .gD') ??
      doc.querySelector('span.gD[email], .gD');
    if (!bodyEl && !senderEl) return null;

    const senderEmail =
      senderEl?.getAttribute('email')?.trim() ??
      extractAddressFromText(senderEl?.textContent ?? '').email;
    const senderName =
      senderEl?.getAttribute('name')?.trim() ??
      (senderEl?.textContent ?? '').trim();
    if (!senderEmail && !subjectEl?.textContent?.trim()) return null;

    const replyToEl =
      msgContainer?.querySelector('[data-reply-to], span[replyto]') ??
      doc.querySelector('[data-reply-to], span[replyto]');
    const replyToEmail =
      replyToEl?.getAttribute('data-reply-to')?.trim() ??
      replyToEl?.getAttribute('replyto')?.trim() ??
      undefined;

    return {
      provider,
      senderName,
      senderEmail,
      ...(replyToEmail ? { replyToEmail } : {}),
      subject: (subjectEl?.textContent ?? '').trim(),
      bodyText: (bodyEl?.textContent ?? '').trim().slice(0, MAX_BODY_CHARS),
      links: collectLinks(bodyEl),
      attachments: collectAttachments(msgContainer ?? doc, [
        '.aZo [download_url]',
        '.aV3',
        '.aZo span',
      ]),
    };
  }

  if (provider === 'outlook') {
    const bodyEl = doc.querySelector(
      '[aria-label="Message body"], [data-test-id="mailMessageBodyContainer"], .ReadingPaneContents',
    );
    const subjectEl = doc.querySelector(
      '[role="heading"][aria-level="2"], [data-testid="Subject"], .allowTextSelection[role="heading"]',
    );
    if (!bodyEl) return null;

    const senderEl = doc.querySelector(
      '[data-testid="Sender"], [aria-label^="From:"], .OZZZK',
    );
    const parsedSender = extractAddressFromText(
      senderEl?.getAttribute('aria-label')?.replace(/^From:\s*/i, '') ??
        senderEl?.getAttribute('title') ??
        senderEl?.textContent ??
        '',
    );
    if (!parsedSender.email && !subjectEl?.textContent?.trim()) return null;

    return {
      provider,
      senderName: parsedSender.name,
      senderEmail: parsedSender.email,
      subject: (subjectEl?.textContent ?? '').trim(),
      bodyText: (bodyEl.textContent ?? '').trim().slice(0, MAX_BODY_CHARS),
      links: collectLinks(bodyEl),
      attachments: collectAttachments(doc, [
        '[data-testid="attachment-item"] [title]',
        '[aria-label*="attachment" i]',
      ]),
    };
  }

  if (provider === 'yahoo') {
    const bodyEl = doc.querySelector(
      '[data-test-id="message-view-body-content"], .msg-body',
    );
    if (!bodyEl) return null;
    const subjectEl = doc.querySelector('[data-test-id="message-group-subject-text"]');
    const senderEl = doc.querySelector('[data-test-id="message-from"]');
    const parsedSender = extractAddressFromText(senderEl?.textContent ?? '');
    if (!parsedSender.email && !subjectEl?.textContent?.trim()) return null;

    return {
      provider,
      senderName: parsedSender.name,
      senderEmail: parsedSender.email,
      subject: (subjectEl?.textContent ?? '').trim(),
      bodyText: (bodyEl.textContent ?? '').trim().slice(0, MAX_BODY_CHARS),
      links: collectLinks(bodyEl),
      attachments: collectAttachments(doc, [
        '[data-test-id="attachment-filename"]',
        '.attachments-list [title]',
      ]),
    };
  }

  if (provider === 'proton') {
    const bodyEl = doc.querySelector(
      '[data-testid="message-content:body"], .message-content',
    );
    if (!bodyEl) return null;
    const subjectEl = doc.querySelector(
      '[data-testid="conversation-header:subject"], h1.subject',
    );
    const senderAddrEl = doc.querySelector(
      '[data-testid="message-header:from"] [data-testid="recipient-address"]',
    );
    const senderNameEl = doc.querySelector(
      '[data-testid="message-header:from"] [data-testid="recipient-label"]',
    );
    const parsed = extractAddressFromText(
      senderAddrEl?.textContent ??
        doc.querySelector('[data-testid="message-header:from"]')?.textContent ??
        '',
    );
    const senderEmail = parsed.email;
    const senderName = (senderNameEl?.textContent ?? parsed.name).trim();
    if (!senderEmail && !subjectEl?.textContent?.trim()) return null;

    return {
      provider,
      senderName,
      senderEmail,
      subject: (subjectEl?.textContent ?? '').trim(),
      bodyText: (bodyEl.textContent ?? '').trim().slice(0, MAX_BODY_CHARS),
      links: collectLinks(bodyEl),
      attachments: collectAttachments(doc, [
        '[data-testid="attachment-item:name"]',
        '.message-attachment-list-item-name',
      ]),
    };
  }

  // zoho
  const bodyEl = doc.querySelector(
    '.zm_mc, [data-test-id="mail-body"], .mail-content-body',
  );
  if (!bodyEl) return null;
  const subjectEl = doc.querySelector('.zm_subj, h1, h2');
  const senderEl = doc.querySelector('.zm_from, [data-email]');
  const senderEmail =
    senderEl?.getAttribute('data-email')?.trim() ??
    extractAddressFromText(senderEl?.textContent ?? '').email;
  const senderName = extractAddressFromText(senderEl?.textContent ?? '').name;
  if (!senderEmail && !subjectEl?.textContent?.trim()) return null;

  return {
    provider,
    senderName,
    senderEmail,
    subject: (subjectEl?.textContent ?? '').trim(),
    bodyText: (bodyEl.textContent ?? '').trim().slice(0, MAX_BODY_CHARS),
    links: collectLinks(bodyEl),
    attachments: collectAttachments(doc, ['.zm_att_name', '[data-filename]']),
  };
}
