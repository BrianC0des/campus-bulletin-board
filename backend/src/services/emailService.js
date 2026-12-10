import nodemailer from 'nodemailer';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { escapeHtml, safeImageUrl } from '../utils/announcementText.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * In-memory Dev Mailbox store for testing and live demonstrations
 * without requiring live SMTP or external internet connectivity.
 */
export const devMailbox = [];

export function clearDevMailbox() {
  devMailbox.length = 0;
}

let transporter = null;
try {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT) || 465,
      secure: process.env.SMTP_SECURE === 'true' || process.env.SMTP_PORT === '465',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }
} catch (err) {
  console.warn('SMTP Transporter initialization skipped:', err.message);
}

/**
 * Sends or queues an action endorsement email for a Student Organization notice.
 */
export async function sendAdviserActionEmail({
  announcement,
  organization,
  author,
  adviserEmail,
  approveToken,
  rejectToken,
  baseUrl = 'http://localhost:5000',
}) {
  const recipient = process.env.DEMO_ADVISER_EMAIL || adviserEmail;
  const approveUrl = `${baseUrl}/api/announcements/action?token=${approveToken}`;
  const rejectUrl = `${baseUrl}/api/announcements/action?token=${rejectToken}`;

  const subjectTitle = String(announcement?.title ?? '').replace(/[\r\n]+/g, ' ').slice(0, 160);
  const subjectOrganization = String(organization?.name ?? 'Student Org').replace(/[\r\n]+/g, ' ').slice(0, 100);
  const subject = `[Action Required] Endorse Notice: "${subjectTitle}" - ${subjectOrganization}`;
  const safeTitle = escapeHtml(announcement?.title ?? '');
  const safeOrganization = escapeHtml(organization?.name || 'your student organization');
  const safeAuthor = escapeHtml(author?.full_name || 'Student Representative');
  const safeScope = escapeHtml(announcement?.target_scope || 'Campus-Wide');
  const safeBody = escapeHtml(announcement?.body ?? '');
  const rawImages = Array.isArray(announcement?.image_urls) && announcement.image_urls.length
    ? announcement.image_urls
    : announcement?.image_url ? [announcement.image_url] : [];
  const safeImages = [...new Set(rawImages.map(safeImageUrl).filter(Boolean))]
    .slice(0, 10)
    .map((url, index) => `<img src="${escapeHtml(url)}" alt="Announcement image ${index + 1}" style="max-width: 100%; max-height: 320px; object-fit: contain; border-radius: 6px; border: 1px solid #cbd5e1; display: block; margin: 8px auto;" />`)
    .join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(subject)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background: #f4f1e8; margin: 0; padding: 24px; color: #101827; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #d4d1c7; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.06); }
    .header { background: #101827; color: #ffffff; padding: 20px 24px; border-bottom: 3px solid #c9f23a; }
    .header h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: 0.04em; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #94a3b8; }
    .body { padding: 24px; }
    .ann-preview { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin: 16px 0; }
    .ann-title { font-size: 16px; font-weight: 700; color: #0f172a; margin: 0 0 8px; }
    .meta-tag { display: inline-block; font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 4px; background: #e2e8f0; color: #334155; margin-right: 6px; }
    .btn-row { display: flex; gap: 12px; margin: 24px 0 12px; }
    .btn { display: inline-block; padding: 12px 20px; font-size: 13px; font-weight: 700; text-decoration: none; border-radius: 6px; text-align: center; }
    .btn-approve { background: #16a34a; color: #ffffff; }
    .btn-reject { background: #ef4444; color: #ffffff; }
    .footer { font-size: 11px; color: #64748b; margin-top: 20px; border-top: 1px solid #e2e8f0; padding-top: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>PASKIL • DIGITAL SIGNAGE NETWORK</h1>
      <p>Western Mindanao State University • Faculty Endorsement Portal</p>
    </div>
    <div class="body">
      <p>Dear Faculty Adviser,</p>
      <p>A student representative from <strong>${safeOrganization}</strong> has submitted an announcement for broadcast on campus display screens. Your endorsement is required before this notice goes live.</p>

      <div class="ann-preview">
        <div class="ann-title">${safeTitle}</div>
        <div style="margin-bottom: 12px;">
          <span class="meta-tag">Author: ${safeAuthor}</span>
          <span class="meta-tag">Scope: ${safeScope}</span>
        </div>
        ${safeBody ? `<p style="font-size: 13px; color: #334155; margin: 0 0 10px; line-height: 1.5;">${safeBody}</p>` : ''}
        ${safeImages}
      </div>

      <p style="font-size: 13px; font-weight: 600; margin-bottom: 8px;">Choose an action:</p>
      <table border="0" cellpadding="0" cellspacing="0" style="margin: 16px 0;">
        <tr>
          <td style="padding-right: 12px;">
            <a href="${approveUrl}" style="background-color: #16a34a; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 13px; display: inline-block;">
              Approve &amp; Broadcast Live
            </a>
          </td>
          <td>
            <a href="${rejectUrl}" style="background-color: #dc2626; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 13px; display: inline-block;">
              Reject Notice
            </a>
          </td>
        </tr>
      </table>

      <div class="footer">
        <p>This single-use cryptographic token expires in 48 hours.<br>
        Links open a secure confirmation screen to prevent accidental clicks from email scanner bots.</p>
      </div>
    </div>
  </div>
</body>
</html>
  `.trim();

  const emailRecord = {
    id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    to: recipient,
    subject,
    html,
    announcement_id: announcement.id,
    announcement_title: announcement.title,
    organization_name: organization?.name,
    approveUrl,
    rejectUrl,
    sent_at: new Date().toISOString(),
  };

  devMailbox.unshift(emailRecord);
  if (devMailbox.length > 50) devMailbox.pop();

  if (process.env.BREVO_API_KEY) {
    // HTTPS email API: works on hosts that block outbound SMTP ports (e.g. Render free tier).
    try {
      await sendViaBrevo({ to: recipient, subject, html });
      emailRecord.delivered_via = 'brevo';
    } catch (err) {
      console.warn(`[emailService] Brevo delivery failed (${err.message}), stored in devMailbox.`);
    }
  } else if (transporter) {
    try {
      await transporter.sendMail({
        from: process.env.FROM_EMAIL || `"Paskil Signage" <${process.env.SMTP_USER}>`,
        to: recipient,
        subject,
        html,
      });
      emailRecord.delivered_via = 'smtp';
    } catch (err) {
      console.warn(`[emailService] SMTP transmission failed (${err.message}), stored in devMailbox.`);
    }
  }

  return emailRecord;
}

/**
 * Sends one email through Brevo's transactional HTTP API.
 * Needs BREVO_API_KEY and FROM_EMAIL (a sender address verified in Brevo).
 */
async function sendViaBrevo({ to, subject, html }) {
  const senderEmail = process.env.FROM_EMAIL;
  if (!senderEmail) throw new Error('FROM_EMAIL is not set');

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { email: senderEmail, name: process.env.FROM_NAME || 'PASKIL' },
      to: [{ email: to }],
      subject,
      htmlContent: html,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    throw new Error(`HTTP ${res.status} ${detail}`);
  }
}
