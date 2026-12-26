// Письма о списании по подписке: за 1–3 дня до автосписания (billing-scheduler) и о паузе
// (cancel-subscription). Чистый модуль.
import { escapeHtml } from './crypto.ts';
import { emailLayout } from './emailLayout.ts';

type Email = { subject: string; html: string; plaintext: string };

function letter(subject: string, lines: string[]): Email {
  return {
    subject,
    html: emailLayout({
      paragraphs: lines.map(escapeHtml),
      button: { label: 'Открыть студию', href: 'https://avtorstudio.com/books' },
      note: 'Вопросы — support@avtorstudio.com. Условия — avtorstudio.com/offer',
    }),
    plaintext: [...lines, '', 'Открыть студию: https://avtorstudio.com/books', 'Вопросы: support@avtorstudio.com'].join('\n'),
  };
}

/** resumes — списание в конце паузы: planExpiresAt тогда дата её конца. */
export function billingReminderEmail(planExpiresAt: string, sum: string, period: string, resumes = false): Email {
  const date = new Date(planExpiresAt).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
  if (resumes) {
    return letter(`Пауза подписки Pro заканчивается ${date}`, [
      `${date} заканчивается пауза: спишем ${sum} за следующий ${period} с карты, которой вы оплачивали подписку, и Pro вернётся.`,
      'Если возвращаться не нужно — отмените подписку в «Настройки → Подписка» до этой даты. Списаний не будет.',
    ]);
  }
  return letter(`Подписка Pro продлится ${date}`, [
    `${date} подписка Pro продлится автоматически: спишем ${sum} за следующий ${period} с карты, которой вы оплачивали подписку.`,
    'Если продлевать не нужно — отмените автопродление в «Настройки → Подписка» до этой даты. Доступ сохранится до конца оплаченного периода.',
  ]);
}

/** Подтверждение паузы: до какого числа действует Pro, когда и сколько спишем. */
export function pauseConfirmationEmail(paidUntil: string, resumeAt: string, sum: string): Email {
  const day = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow',
  });
  return letter(`Подписка Pro на паузе до ${day(resumeAt)}`, [
    'Вы поставили подписку Pro на паузу.',
    `До ${day(paidUntil)} действует Pro, потом начнётся бесплатный план: книги и всё написанное останутся, списаний не будет.`,
    `${day(resumeAt)} спишем ${sum} за месяц с карты, которой вы оплачивали подписку, и Pro вернётся. За несколько дней напомним письмом.`,
    'Вернуться раньше или отменить подписку можно в любой момент: «Настройки → Подписка».',
  ]);
}
