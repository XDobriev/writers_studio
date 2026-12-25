// Отправка писем через Resend.
// Secrets: RESEND_API_KEY (обязателен), EMAIL_FROM (необязателен, "Имя <адрес>").
// Домен отправителя должен быть подтверждён в Resend (SPF/DKIM), иначе письма уйдут только владельцу аккаунта.

const RESEND_URL = 'https://api.resend.com/emails';
const DEFAULT_FROM = 'Авторская студия <studio@avtorstudio.com>';

/** Синтетические адреса Telegram/VK (*.local) и пустые — не доставляемы. */
export function isDeliverableEmail(email: string | null | undefined): email is string {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && !e.endsWith('.local');
}

// То же правило, что в RPC create_book_invitation и request_contact_email: «x<имя@почта>» — тот же ящик под новой строкой.
// Не-ASCII: почта сводит «ｇmail.com» к gmail.com, и лимит писем на один ящик обходился бы.
const NOT_IN_ADDRESS = /[<>()[\],;:"\\]|[^\x21-\x7e]|\.$/;

/** Адрес, который ввёл человек: в нижнем регистре; null — письмо туда отправлять нельзя. */
export function parseAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && isDeliverableEmail(email) && !NOT_IN_ADDRESS.test(email) ? email : null;
}

/**
 * Куда писать о деньгах (подтверждение, напоминание, неудачное списание) и что класть в Receipt:
 * адрес аккаунта, а если он синтетический (Telegram/VK) — адрес, введённый на странице
 * оплаты Робокассы (profiles.billing_email из ResultURL EMail). Иначе null.
 */
export function contactEmail(authEmail: string | null | undefined, billingEmail: string | null | undefined): string | null {
  if (isDeliverableEmail(authEmail)) return authEmail;
  if (isDeliverableEmail(billingEmail)) return billingEmail;
  return null;
}

export async function sendEmail(msg: {
  to: string;
  subject: string;
  html: string;
  plaintext: string;
  headers?: Record<string, string>;
  /** Отправитель конкретного письма (личные письма); иначе EMAIL_FROM или DEFAULT_FROM. */
  from?: string;
  replyTo?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return { ok: false, error: 'RESEND_API_KEY is not set' };
  if (!isDeliverableEmail(msg.to)) return { ok: false, error: 'undeliverable address' };
  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      // Без предела зависшая почта останавливает вызвавший прогон, в billing-scheduler — списания.
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        from: msg.from || Deno.env.get('EMAIL_FROM') || DEFAULT_FROM,
        ...(msg.replyTo && { reply_to: msg.replyTo }),
        to: [msg.to],
        subject: msg.subject,
        html: msg.html,
        text: msg.plaintext,
        ...(msg.headers && { headers: msg.headers }),
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({})) as { name?: string; message?: string };
      return { ok: false, error: `resend ${res.status} ${data.name ?? ''} ${data.message ?? ''}`.trim() };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
