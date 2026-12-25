// Письмо для подтверждения почты: авторам, вошедшим через Telegram и VK (docs/features/letters-consent.md).
// Уходит на ещё не подтверждённый адрес, поэтому в нём нет ничего, что ввёл пользователь.
import { emailLayout } from './emailLayout.ts';

export const confirmLink = (token: string) => `https://avtorstudio.com/confirm-email?token=${token}`;

export function contactEmailLetter(link: string): { subject: string; html: string; plaintext: string } {
  const lines = [
    'Этот адрес указали в Авторской студии, чтобы получать письма о своей книге: итог недели, напоминание, если неделю не заходили, и иногда предложения по тарифам.',
    'Подтвердите, что адрес ваш. Ссылка действует 7 дней.',
  ];
  const note = 'Если вы этого не просили, ничего не делайте: без подтверждения писем не будет.';
  return {
    subject: 'Подтвердите почту для писем о книге',
    html: emailLayout({
      title: 'Подтвердите почту',
      paragraphs: lines,
      button: { label: 'Подтвердить', href: link },
      note: `${note} Вопросы: support@avtorstudio.com`,
    }),
    plaintext: [...lines, '', `Подтвердить: ${link}`, '', note].join('\n'),
  };
}
