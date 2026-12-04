// Письмо неактивным 7+ дней. Отправляет retention-email. Чистый модуль.
import { escapeHtml } from './crypto.ts';
import { emailLayout, emailLink } from './emailLayout.ts';

export function retentionEmail(name: string, title: string, unsubscribeUrl: string): { subject: string; html: string; plaintext: string } {
  return {
    subject: `«${title}» ждёт вас`,
    html: emailLayout({
      paragraphs: [
        `${escapeHtml(name)},`,
        `Вы давно не заходили в студию.<br><strong>«${escapeHtml(title)}»</strong> всё ещё здесь — ждёт продолжения.`,
        'Один абзац сегодня — и текст снова движется.',
      ],
      button: { label: 'Вернуться к книге →', href: 'https://avtorstudio.com/books' },
      note: 'Если что-то мешает писать — просто ответьте на это письмо.<br>— Хамзат, автор студии<br><br>' + emailLink(unsubscribeUrl, 'Отписаться от писем'),
    }),
    plaintext: `${buildPlaintext(name, title)}\n\nОтписаться от писем: ${unsubscribeUrl}`,
  };
}

function buildPlaintext(name: string, title: string): string {
  return [
    `${name},`,
    ``,
    `Вы давно не заходили в студию.`,
    `«${title}» всё ещё здесь — ждёт продолжения.`,
    ``,
    `Один абзац сегодня — и текст снова движется.`,
    ``,
    `Вернуться к книге: https://avtorstudio.com/books`,
    ``,
    `— Хамзат, автор студии`,
  ].join('\n');
}
