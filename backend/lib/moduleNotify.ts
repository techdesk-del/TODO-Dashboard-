/**
 * backend/lib/moduleNotify.ts
 * Shared notification helpers for the MOM and Internal Inventory modules:
 *  - In-app notifications (persisted + broadcast in real time)
 *  - Branded HTML emails (reuses the UrbanGaon email transport & header)
 *
 * All helpers are fire-and-forget safe: they never throw to the caller.
 */

import { InAppNotificationModel } from '@/models/InAppNotification';
import { broadcastNotificationMutation } from '@/lib/events';
import {
  createEmailTransporter,
  getEmailHeaderHtml,
  getEmailLogoAttachments,
  PRODUCTION_WORKSPACE_URL,
} from '@/lib/email';
import type { NotificationEventType } from '@/types';

export interface Recipient {
  email: string;
  name: string;
}

/** Escapes user-provided text before embedding it in email HTML. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** De-duplicates recipients by email and removes the excluded (usually the actor) address. */
export function uniqueRecipients(list: Array<Partial<Recipient> | undefined | null>, excludeEmail?: string): Recipient[] {
  const seen = new Set<string>();
  const exclude = String(excludeEmail || '').toLowerCase().trim();
  const out: Recipient[] = [];
  for (const r of list) {
    const email = String(r?.email || '').toLowerCase().trim();
    if (!email || !email.includes('@') || email === exclude || seen.has(email)) continue;
    seen.add(email);
    out.push({ email, name: String(r?.name || 'Team Member').trim() });
  }
  return out;
}

export async function createInAppNotification(opts: {
  recipient: Recipient;
  title: string;
  message: string;
  type: NotificationEventType;
  refId?: string;
}): Promise<void> {
  try {
    const payload = {
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      recipientEmail: opts.recipient.email,
      recipientName: opts.recipient.name,
      title: opts.title.slice(0, 300),
      message: opts.message.slice(0, 1000),
      type: opts.type,
      taskId: opts.refId,
      read: false,
      createdAt: new Date().toISOString(),
    };
    const doc = await InAppNotificationModel.create(payload);
    broadcastNotificationMutation({
      action: 'CREATED',
      recipientEmail: payload.recipientEmail,
      notificationId: payload.id,
      notification: doc?.toObject ? doc.toObject() : payload,
    });
  } catch (err) {
    console.warn('[ModuleNotify] In-app notification failed:', err);
  }
}

/**
 * Sends a branded UrbanGaon email.
 * `rows` render as a label/value summary box; `bodyHtml` is appended as-is (caller must escape).
 */
export async function sendModuleEmail(opts: {
  to: Recipient;
  subject: string;
  headerSubtitle: string;
  intro: string;
  rows?: Array<[string, string]>;
  bodyHtml?: string;
  accent?: string;
}): Promise<boolean> {
  try {
    const { transporter } = await createEmailTransporter();
    const from = process.env.EMAIL_FROM || '"UrbanGaon Tasks" <notifications@urbangaon.com>';
    const accent = opts.accent || '#2563eb';
    const rowsHtml = (opts.rows || [])
      .filter(([, v]) => String(v || '').trim().length > 0)
      .map(
        ([label, value]) =>
          `<tr><td style="padding:6px 10px;color:#64748b;font-size:12px;font-weight:700;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:6px 10px;color:#0f172a;font-size:13px;">${escapeHtml(value)}</td></tr>`
      )
      .join('');

    const html = `<!DOCTYPE html>
<html>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;padding:20px;margin:0;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;box-shadow:0 4px 16px rgba(15,23,42,0.06);">
    ${getEmailHeaderHtml(escapeHtml(opts.headerSubtitle), PRODUCTION_WORKSPACE_URL)}
    <div style="padding:24px;">
      <p style="margin-top:0;color:#0f172a;">Dear <strong>${escapeHtml(opts.to.name)}</strong>,</p>
      <p style="color:#475569;line-height:1.6;">${escapeHtml(opts.intro)}</p>
      ${rowsHtml ? `<table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid ${accent};border-radius:8px;margin:16px 0;">${rowsHtml}</table>` : ''}
      ${opts.bodyHtml || ''}
      <div style="text-align:center;margin:24px 0 8px 0;">
        <a href="${PRODUCTION_WORKSPACE_URL}" target="_blank" style="display:inline-block;background:${accent};color:#ffffff !important;padding:12px 28px;border-radius:8px;font-weight:800;font-size:14px;text-decoration:none;">Open UrbanGaon Workspace</a>
      </div>
      <p style="font-size:11px;color:#94a3b8;text-align:center;margin-bottom:0;">This is an automated message from the UrbanGaon TODO platform.</p>
    </div>
  </div>
</body>
</html>`;

    await transporter.sendMail({
      from,
      to: opts.to.email,
      subject: opts.subject,
      html,
      attachments: getEmailLogoAttachments(),
    });
    return true;
  } catch (err) {
    console.warn('[ModuleNotify] Email failed:', err);
    return false;
  }
}
