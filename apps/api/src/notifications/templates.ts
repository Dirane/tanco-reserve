import type { NotificationContext, NotificationType, RenderedEmail } from './types';

/**
 * Email + SMS templates. Plain functions (no template engine): every variable is HTML-escaped,
 * layout is table-based with inline styles (the only thing every mail client renders), text
 * contrast on the accent colour is checked, and every email has a plain-text part.
 */

export function escapeHtml(s: string | number | null | undefined): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const FALLBACK_ACCENT = '#0F766E';

function luminance(hex: string): number {
  const v = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  const [r, g, b] = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

/** A safe accent colour plus the text colour (white or near-black) that meets WCAG AA on it. */
export function accentColors(accent: string | null | undefined) {
  const bg = /^#[0-9a-f]{6}$/i.test(accent ?? '') ? accent! : FALLBACK_ACCENT;
  const fg = contrastRatio(bg, '#ffffff') >= 4.5 ? '#ffffff' : '#111827';
  return { bg, fg };
}

interface Layout {
  ctx: NotificationContext;
  preheader: string;
  heading: string;
  intro: string;
  details?: [string, string | null | undefined][];
  cta?: { label: string; url: string };
  paragraphs?: string[];
  audience?: 'guest' | 'restaurant';
}

function detailsRows(ctx: NotificationContext): [string, string | null][] {
  return [
    ['Date', ctx.local_date_label],
    ['Time', `${ctx.local_time_label} (${ctx.timezone})`],
    ['Guests', String(ctx.party_size)],
    ['Name', ctx.guest_name],
    ['Reference', ctx.reference],
    ['Location', ctx.location],
  ];
}

function html(l: Layout): string {
  const { ctx } = l;
  const { bg, fg } = accentColors(ctx.restaurant.accent_color);
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const rows = (l.details ?? [])
    .filter(([, v]) => v)
    .map(
      ([k, v]) =>
        `<tr><th scope="row" align="left" style="padding:8px 12px 8px 0;font-weight:600;color:#4b5563;font-size:14px;vertical-align:top;white-space:nowrap;">${escapeHtml(k)}</th><td style="padding:8px 0;color:#111827;font-size:15px;">${escapeHtml(v)}</td></tr>`,
    )
    .join('');
  const cta = l.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px;"><tr><td style="border-radius:8px;background:${bg};"><a href="${escapeHtml(l.cta.url)}" style="display:inline-block;padding:12px 22px;font-family:${font};font-size:16px;font-weight:600;color:${fg};text-decoration:none;border-radius:8px;">${escapeHtml(l.cta.label)}</a></td></tr></table><p style="margin:0 0 16px;font-size:13px;color:#6b7280;">Or open this link: <a href="${escapeHtml(l.cta.url)}" style="color:#1f2937;word-break:break-all;">${escapeHtml(l.cta.url)}</a></p>`
    : '';
  const paras = (l.paragraphs ?? []).map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#374151;">${escapeHtml(p)}</p>`).join('');
  const contact = [ctx.restaurant.phone ? `Call ${ctx.restaurant.phone}` : null, ctx.restaurant.address].filter(Boolean).join(' · ');
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(l.heading)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(l.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f4f6;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;font-family:${font};">
<tr><td style="background:${bg};color:${fg};padding:20px 28px;font-size:18px;font-weight:700;">${escapeHtml(ctx.restaurant.name)}</td></tr>
<tr><td style="padding:28px;">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#111827;">${escapeHtml(l.heading)}</h1>
<p style="margin:0 0 18px;font-size:15px;line-height:1.55;color:#374151;">${escapeHtml(l.intro)}</p>
${rows ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;margin:0 0 8px;">${rows}</table>` : ''}
${cta}${paras}
</td></tr>
<tr><td style="padding:18px 28px;background:#f9fafb;font-size:13px;line-height:1.5;color:#6b7280;">${escapeHtml(ctx.restaurant.name)}${contact ? `<br>${escapeHtml(contact)}` : ''}<br>Sent by Tanco Reserve on behalf of the restaurant.</td></tr>
</table></td></tr></table>
</body></html>`;
}

function text(l: Layout): string {
  const lines = [l.heading, '', l.intro, ''];
  for (const [k, v] of l.details ?? []) if (v) lines.push(`${k}: ${v}`);
  if (l.cta) lines.push('', `${l.cta.label}: ${l.cta.url}`);
  if (l.paragraphs?.length) lines.push('', ...l.paragraphs);
  lines.push('', '--', l.ctx.restaurant.name);
  if (l.ctx.restaurant.phone) lines.push(l.ctx.restaurant.phone);
  if (l.ctx.restaurant.address) lines.push(l.ctx.restaurant.address);
  return lines.join('\n');
}

function render(subject: string, l: Layout): RenderedEmail {
  return { subject, html: html(l), text: text(l) };
}

const when = (c: NotificationContext) => `${c.local_date_short} at ${c.local_time_label}`;

export function renderEmail(type: NotificationType, c: NotificationContext): RenderedEmail {
  const name = c.restaurant.name;
  const manage = { label: 'View or change your booking', url: c.manage_url };
  const callUs = c.restaurant.phone ? `Questions? Call ${name} on ${c.restaurant.phone}.` : `Questions? Reply to the restaurant directly.`;
  switch (type) {
    case 'confirmed':
      return render(`Booking confirmed: ${name}, ${when(c)}`, {
        ctx: c,
        preheader: `Table for ${c.party_size}, ${when(c)}. Reference ${c.reference}.`,
        heading: `You're booked, ${c.guest_name}`,
        intro: `Your table at ${name} is confirmed. We've attached a calendar file so you can add it to your calendar.`,
        details: detailsRows(c),
        cta: manage,
        paragraphs: [c.note ? `Your note: ${c.note}` : '', callUs].filter(Boolean),
      });
    case 'pending_payment':
      return render(`Action needed: pay your deposit for ${name}`, {
        ctx: c,
        preheader: `Pay the ${c.amount?.formatted ?? ''} deposit to confirm your table.`,
        heading: 'Complete your deposit to confirm',
        intro: `We're holding a table for you at ${name}. Your booking is confirmed once the deposit${c.amount ? ` of ${c.amount.formatted}` : ''} is paid. The hold expires soon.`,
        details: [...detailsRows(c), ['Deposit', c.amount?.formatted]],
        cta: { label: 'Pay deposit', url: c.checkout_url ?? c.manage_url },
        paragraphs: [`You can also manage the booking here: ${c.manage_url}`, callUs],
      });
    case 'rescheduled':
      return render(`Booking changed: ${name}, now ${when(c)}`, {
        ctx: c,
        preheader: `Your booking is now ${when(c)}.`,
        heading: 'Your booking has been changed',
        intro: `Here are the new details for your table at ${name}. An updated calendar file is attached.`,
        details: detailsRows(c),
        cta: manage,
        paragraphs: [callUs],
      });
    case 'cancelled':
      return render(`Booking cancelled: ${name}, ${when(c)}`, {
        ctx: c,
        preheader: `Reference ${c.reference} has been cancelled.`,
        heading: 'Your booking is cancelled',
        intro: `Your table at ${name} on ${when(c)} has been cancelled.`,
        details: [...detailsRows(c), ['Reason', c.cancel_reason]],
        paragraphs: [
          c.amount ? `A refund of ${c.amount.formatted} is on its way to your original payment method.` : '',
          'We hope to see you another time.',
          callUs,
        ].filter(Boolean),
      });
    case 'cancelled_restaurant':
      return render(`Cancellation: ${c.guest_name}, ${c.party_size} guests, ${when(c)}`, {
        ctx: c,
        audience: 'restaurant',
        preheader: `${c.guest_name} cancelled ${c.reference}.`,
        heading: 'A booking was cancelled',
        intro: `${c.guest_name} (${c.party_size} ${c.party_size === 1 ? 'guest' : 'guests'}) cancelled their booking for ${when(c)}. The table is free again.`,
        details: [...detailsRows(c), ['Email', c.guest_email], ['Phone', c.guest_phone], ['Reason', c.cancel_reason]],
      });
    case 'reminder_24h':
      return render(`Reminder: ${name} tomorrow at ${c.local_time_label}`, {
        ctx: c,
        preheader: `See you ${when(c)}.`,
        heading: `See you tomorrow, ${c.guest_name}`,
        intro: `This is a reminder of your table at ${name}. If your plans have changed, please let us know so we can offer the table to someone else.`,
        details: detailsRows(c),
        cta: manage,
        paragraphs: [callUs],
      });
    case 'payment_receipt':
      return render(`Receipt: deposit paid for ${name}`, {
        ctx: c,
        preheader: `We received your ${c.amount?.formatted ?? ''} deposit.`,
        heading: 'Deposit received',
        intro: `Thank you. We received your deposit${c.amount ? ` of ${c.amount.formatted}` : ''} for your booking at ${name}.`,
        details: [['Amount', c.amount?.formatted], ['Reference', c.reference], ['Date', c.local_date_label], ['Time', c.local_time_label]],
        cta: manage,
        paragraphs: ['Keep this email as your receipt.', callUs],
      });
    case 'refund':
      return render(`Refund issued: ${name}`, {
        ctx: c,
        preheader: `${c.amount?.formatted ?? 'Your deposit'} is being refunded.`,
        heading: 'Your refund is on its way',
        intro: `We've refunded ${c.amount?.formatted ?? 'your deposit'} for booking ${c.reference} at ${name}. It usually reaches your account within 5 to 10 business days.`,
        details: [['Refund', c.amount?.formatted], ['Reference', c.reference]],
        paragraphs: [callUs],
      });
  }
}

/** SMS bodies (short, no HTML). Only confirmed and reminder are sent by SMS. */
export function renderSms(type: NotificationType, c: NotificationContext): string | null {
  switch (type) {
    case 'confirmed':
      return `${c.restaurant.name}: you're booked for ${c.party_size} on ${when(c)}. Ref ${c.reference}. Manage: ${c.manage_url} Reply STOP to opt out.`;
    case 'reminder_24h':
      return `Reminder from ${c.restaurant.name}: table for ${c.party_size} tomorrow at ${c.local_time_label}. Change or cancel: ${c.manage_url} Reply STOP to opt out.`;
    default:
      return null;
  }
}

export function formatMoney(minor: number, currency: string): string {
  const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency });
  const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  return fmt.format(minor / 10 ** digits);
}
