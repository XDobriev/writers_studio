// Письмо «не удалось продлить Pro» (G-6): после первой неудачной попытки автосписания
// за период. Отправляет billing-scheduler, один раз на plan_expires_at
// (claim_billing_failure_notice). Чистый модуль — тестируется из src/lib.
import { escapeHtml } from './crypto.ts';
import { emailLayout } from './emailLayout.ts';

/** Дней после окончания периода до понижения (downgrade_expired_subscriptions, p_grace). */
export const GRACE_DAYS = 3;

function fmtDate(d: Date): string {
  return d.toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
}

export function billingFailureEmail(planExpiresAt: string, now: Date = new Date()): { subject: string; html: string; plaintext: string } {
  const lapse = new Date(new Date(planExpiresAt).getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000);
  const lines = [
    'Не получилось списать оплату за следующий период подписки Pro: банк отклонил платёж. Так бывает, если на карте не хватило денег, карта истекла или её перевыпустили.',
    'Мы попробуем списать ещё раз в ближайшие дни. Если карта сменилась, оплатите подписку новой картой в «Настройки → Подписка» — автопродление перейдёт на неё.',
    // После паузы период кончился давно: бесплатный план уже действует.
    lapse > now
      ? `Если оплата так и не пройдёт, ${fmtDate(lapse)} подписка перейдёт на бесплатный план. Книги и всё написанное сохранятся.`
      : 'Пока оплата не прошла, действует бесплатный план. Книги и всё написанное на месте.',
  ];
  return {
    subject: 'Не удалось продлить подписку Pro',
    html: emailLayout({
      paragraphs: lines.map(escapeHtml),
      button: { label: 'Открыть студию', href: 'https://avtorstudio.com/books' },
      note: 'Вопросы — support@avtorstudio.com. Условия — avtorstudio.com/offer',
    }),
    plaintext: [...lines, '', 'Открыть студию: https://avtorstudio.com/books', 'Вопросы: support@avtorstudio.com'].join('\n'),
  };
}
