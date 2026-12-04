// Письмо за 1–3 дня до автосписания. Отправляет billing-scheduler. Чистый модуль.
import { escapeHtml } from './crypto.ts';
import { emailLayout } from './emailLayout.ts';

export function billingReminderEmail(planExpiresAt: string, sum: string, period: string): { subject: string; html: string; plaintext: string } {
  const date = new Date(planExpiresAt).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
  const lines = [
    `${date} подписка Pro продлится автоматически: спишем ${sum} за следующий ${period} с карты, которой вы оплачивали подписку.`,
    'Если продлевать не нужно — отмените автопродление в «Настройки → Подписка» до этой даты. Доступ сохранится до конца оплаченного периода.',
  ];
  return {
    subject: `Подписка Pro продлится ${date}`,
    html: emailLayout({
      paragraphs: lines.map(escapeHtml),
      button: { label: 'Открыть студию', href: 'https://avtorstudio.com/books' },
      note: 'Вопросы — support@avtorstudio.com. Условия — avtorstudio.com/offer',
    }),
    plaintext: [...lines, '', 'Открыть студию: https://avtorstudio.com/books', 'Вопросы: support@avtorstudio.com'].join('\n'),
  };
}
