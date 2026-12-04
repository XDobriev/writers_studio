// Письмо об успешной оплате (первая покупка и каждое рекуррентное продление).
// Вызывается из robokassa-webhook в фоне с Bearer = SUPABASE_SERVICE_ROLE_KEY
// (сверяется здесь за постоянное время). Деплой: --no-verify-jwt.
//
// Secrets: RESEND_API_KEY (как retention-email),
// EMAIL_FROM (необязателен). Синтетические адреса *.local (Telegram/VK) пропускаются.
import { escapeHtml, timingSafeEqual } from '../_shared/crypto.ts';
import { bearer, json } from '../_shared/http.ts';
import { isDeliverableEmail, sendEmail } from '../_shared/email.ts';
import { emailLayout, emailLink } from '../_shared/emailLayout.ts';
import { formatRubles } from '../_shared/pricing.ts';

type ConfirmPlan = 'pro_monthly' | 'pro_yearly' | 'lifetime';

interface PaymentConfirmationPayload {
  user_email: string;
  transaction_id: string;
  amount: string;
  plan: ConfirmPlan;
  plan_expires_at?: string;
  auto_renew?: boolean;
}

function planLabel(plan: ConfirmPlan): string {
  switch (plan) {
    case 'pro_monthly': return 'Pro — ежемесячная подписка';
    case 'pro_yearly':  return 'Pro — годовая подписка';
    case 'lifetime':    return 'Lifetime — постоянный доступ';
  }
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
}

function periodLine(p: PaymentConfirmationPayload): string | null {
  if (p.plan === 'lifetime' || !p.plan_expires_at) return null;
  return p.auto_renew
    ? `Оплачено до ${fmtDate(p.plan_expires_at)}. Следующее списание — в этот день, если не отменить подписку в настройках.`
    : `Оплачено до ${fmtDate(p.plan_expires_at)}. Автопродление не подключено.`;
}

function buildEmailHtml(p: PaymentConfirmationPayload, displayAmount: string): string {
  const period = periodLine(p);
  return emailLayout({
    title: 'Оплата получена',
    paragraphs: [
      'Спасибо. Ваш тариф активирован.',
      `<strong>Тариф:</strong> ${escapeHtml(planLabel(p.plan))}<br><strong>Сумма:</strong> ${escapeHtml(displayAmount)}`
        + (period ? `<br>${escapeHtml(period)}` : '')
        + `<br>Счёт: ${escapeHtml(p.transaction_id)}`,
      `Если у вас есть вопросы — напишите на ${emailLink('mailto:support@avtorstudio.com', 'support@avtorstudio.com')}. `
        + `${p.plan === 'lifetime' ? 'Условия Lifetime описаны в' : 'Возврат за Pro в течение 14 дней по'} `
        + `${emailLink('https://avtorstudio.com/offer', 'оферте')}.`,
    ],
    note: emailLink('https://avtorstudio.com', 'avtorstudio.com'),
  });
}

function buildEmailText(p: PaymentConfirmationPayload, amount: string): string {
  const period = periodLine(p);
  return [
    'АВТОРСКАЯ СТУДИЯ — Подтверждение оплаты',
    '',
    `Тариф: ${planLabel(p.plan)}`,
    `Сумма: ${amount}`,
    ...(period ? [period] : []),
    `Счёт: ${p.transaction_id}`,
    '',
    'По вопросам: support@avtorstudio.com',
    p.plan === 'lifetime' ? 'Условия Lifetime: avtorstudio.com/offer' : 'Возврат за Pro в течение 14 дней по оферте: avtorstudio.com/offer',
  ].join('\n');
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceKey) return json(500, { error: 'server misconfigured' });
  const token = bearer(req);
  if (!token || !timingSafeEqual(token, serviceKey)) return json(401, { error: 'unauthorized' });

  let payload: PaymentConfirmationPayload;
  try {
    payload = await req.json();
  } catch {
    return json(400, { error: 'invalid json' });
  }

  const { user_email, transaction_id, amount, plan } = payload;
  const amountInRubles = typeof amount === 'string' && /^\d+(?:[.,]\d+)?$/.test(amount)
    ? Number(amount.replace(',', '.')) : NaN;
  if (!user_email || !transaction_id || !Number.isFinite(amountInRubles) || amountInRubles <= 0
    || !['pro_monthly', 'pro_yearly', 'lifetime'].includes(plan)) {
    return json(400, { error: 'missing or invalid fields' });
  }
  if (!isDeliverableEmail(user_email)) return json(200, { ok: true, skipped: 'undeliverable address' });

  const displayAmount = formatRubles(amountInRubles);
  const sent = await sendEmail({
    to: user_email,
    subject: `Оплата подтверждена — ${planLabel(plan)}`,
    html: buildEmailHtml(payload, displayAmount),
    plaintext: buildEmailText(payload, displayAmount),
  });
  if (!sent.ok) {
    console.error(`[payment-confirmation] send failed tx=${transaction_id}: ${sent.error}`);
    return json(502, { error: 'send failed' });
  }
  return json(200, { ok: true });
});
