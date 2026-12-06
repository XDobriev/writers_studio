// Личное письмо основателя «Что мешает писать?» (#22 в docs/email-map.md). Отправляет founder-letter
// вручную. Без кнопки: ждём ответа на письмо. Отправитель и reply-to — решения 2 и 3 в email-map.
import { escapeHtml } from './crypto.ts';
import { emailLayout, emailLink } from './emailLayout.ts';

export const FOUNDER_FROM = 'Хамзат из Авторской студии <studio@avtorstudio.com>';
export const SUPPORT_REPLY_TO = 'support@avtorstudio.com';

const BODY = [
  'Это Хамзат, я делаю Авторскую студию. Вы давно не заходили, и я хочу спросить прямо: что мешает писать?',
  'Может быть, в редакторе чего-то не хватает или что-то неудобно. А может, сейчас просто не до книги.',
  'Ответьте на это письмо хотя бы одной строкой. Я читаю каждый ответ сам, и он поможет сделать студию лучше.',
];

export function founderLetterEmail(name: string, unsubscribeUrl: string): { subject: string; html: string; plaintext: string } {
  return {
    subject: 'Что мешает писать?',
    html: emailLayout({
      paragraphs: [`${escapeHtml(name)}, здравствуйте.`, ...BODY, '— Хамзат, автор студии'],
      note: emailLink(unsubscribeUrl, 'Отписаться от писем'),
    }),
    plaintext: [`${name}, здравствуйте.`, '', ...BODY.flatMap((p) => [p, '']), '— Хамзат, автор студии', '', `Отписаться от писем: ${unsubscribeUrl}`].join('\n'),
  };
}
