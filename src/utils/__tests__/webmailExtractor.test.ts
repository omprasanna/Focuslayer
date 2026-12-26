// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { extractOpenedEmailFromDom } from '../webmailExtractor.ts';

describe('webmailExtractor', () => {
  it('returns null on inbox list views without an opened message', () => {
    document.body.innerHTML = '<div><table><tr><td>Inbox row</td></tr></table></div>';
    expect(extractOpenedEmailFromDom(document, 'mail.google.com')).toBeNull();
    expect(extractOpenedEmailFromDom(document, 'example.com')).toBeNull();
  });

  it('extracts sender, subject, links, and attachments from Gmail DOM', () => {
    document.body.innerHTML = `
      <div>
        <h2 class="hP">Urgent PayPal Notice</h2>
        <span class="gD" email="scam@gmail.com" name="PayPal Support">PayPal Support</span>
        <div class="a3s aiL">
          Please verify your account:
          <a href="https://evil.example/login">https://www.paypal.com</a>
        </div>
        <div class="aZo"><span>invoice.pdf.exe</span></div>
      </div>
    `;
    const extracted = extractOpenedEmailFromDom(document, 'mail.google.com');
    expect(extracted).toMatchObject({
      provider: 'gmail',
      senderName: 'PayPal Support',
      senderEmail: 'scam@gmail.com',
      subject: 'Urgent PayPal Notice',
    });
    expect(extracted?.links[0]?.href).toBe('https://evil.example/login');
    expect(extracted?.attachments).toContain('invoice.pdf.exe');
  });

  it('extracts opened message metadata from Outlook Web DOM', () => {
    document.body.innerHTML = `
      <div>
        <div role="heading" aria-level="2">Security Alert</div>
        <div data-testid="Sender" aria-label="From: Microsoft Team <alert@random.example>"></div>
        <div aria-label="Message body">
          Action required <a href="https://example.org/reset">Reset</a>
        </div>
        <div data-testid="attachment-item"><span title="update.bat">update.bat</span></div>
      </div>
    `;
    const extracted = extractOpenedEmailFromDom(document, 'outlook.live.com');
    expect(extracted).toMatchObject({
      provider: 'outlook',
      senderName: 'Microsoft Team',
      senderEmail: 'alert@random.example',
      subject: 'Security Alert',
    });
    expect(extracted?.attachments).toContain('update.bat');
  });

  it('extracts the latest expanded message and its matching sender in a multi-message Gmail thread', () => {
    document.body.innerHTML = `
      <div>
        <h2 class="hP">Re: Quarterly Invoice</h2>
        <div data-message-id="msg-1">
          <span class="gD" email="friend@company.com" name="Trusted Colleague">Trusted Colleague</span>
          <div class="a3s aiL">Original note <a href="https://company.com/docs">Docs</a></div>
        </div>
        <div data-message-id="msg-2">
          <span class="gD" email="scam@evil.example" name="PayPal Support">PayPal Support</span>
          <div class="a3s aiL">
            Urgent verify <a href="https://evil.example/steal">https://paypal.com</a>
          </div>
          <div class="aZo"><span>statement.pdf.exe</span></div>
        </div>
      </div>
    `;
    const extracted = extractOpenedEmailFromDom(document, 'mail.google.com');
    expect(extracted).toMatchObject({
      provider: 'gmail',
      senderName: 'PayPal Support',
      senderEmail: 'scam@evil.example',
      subject: 'Re: Quarterly Invoice',
    });
    expect(extracted?.links[0]?.href).toBe('https://evil.example/steal');
    expect(extracted?.attachments).toEqual(['statement.pdf.exe']);
  });
});
