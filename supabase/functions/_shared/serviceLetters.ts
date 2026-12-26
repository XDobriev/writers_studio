// Служебные письма (G-24, G-29, docs/email-map.md № 7, 10, 11, 24, 25): приветствие, проба Pro и подписка.
// Согласие не нужно, поэтому в текстах нет цен, скидок и призыва купить. Чистый модуль.
import { escapeHtml } from './crypto.ts';
import { emailLayout } from './emailLayout.ts';

export type ServiceLetter = {
  letter: 'welcome' | 'trial_started' | 'trial_ending' | 'renewal_cancelled' | 'pro_ended';
  /** Конец пробы или оплаченного периода; у welcome — дата регистрации. */
  ends_at: string;
  /** welcome: 'has_book' — книга уже создана; trial_started: 'auto' — проба включилась сама; pro_ended: 'declined' — банк отклонил оплату, 'cancelled' — отменил из паузы. */
  variant: string | null;
};

const MSK = 'Europe/Moscow';
const FREE_EXPORT = 'Их можно читать, править и скачивать в TXT, HTML и Markdown.';
const FREE_LIMITS = 'в пределах бесплатного плана: одна книга, в ней 3 героя, 10 событий и 10 статей энциклопедии.';
const VERSIONS = 'У каждой главы останутся 10 последних автокопий, более старые удалятся, когда вы продолжите её править. Версии, которым вы дали название, не удалятся, но открыть их можно';

/** «20 января», а для другого года «20 января 2028»: годовая подписка кончается нескоро. */
function day(iso: string, now: Date): string {
  const date = new Date(iso);
  const year = (d: Date) => d.toLocaleDateString('en-US', { year: 'numeric', timeZone: MSK });
  const text = date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: MSK });
  // Проба через Новый год кончается через несколько дней, год там лишний.
  const soon = Math.abs(date.getTime() - now.getTime()) < 60 * 24 * 60 * 60 * 1000;
  return year(date) === year(now) || soon ? text : `${text} ${year(date)}`;
}

function content({ letter, ends_at, variant }: ServiceLetter, now: Date): { subject: string; title: string; lines: string[]; button?: string } {
  const date = day(ends_at, now);
  switch (letter) {
    // Имени автора в письме нет: почта при регистрации не подтверждена, чужой текст в письмо не пускаем.
    case 'welcome':
      return {
        subject: 'Студия открыта',
        title: 'Студия открыта',
        lines: [
          'Вы зарегистрировались в Авторской студии. Это хорошее место для книги.',
          ...(variant === 'has_book'
            ? ['Ваша книга уже на полке. Текст сохраняется сам, пока вы пишете.']
            : [
              'Чтобы начать, дайте книге название. Жанр, обложку и цель по словам можно добавить потом.',
              'Если рукопись уже начата, загрузите её файлом DOCX, TXT или Markdown, и студия разделит её на главы.',
            ]),
          'Если что-то не получится, ответьте на это письмо.',
          'Хамзат, автор студии',
        ],
        button: variant === 'has_book' ? undefined : 'Создать первую книгу',
      };
    case 'trial_started':
      return {
        subject: `Неделя Pro включена до ${date}`,
        title: 'Неделя Pro началась',
        lines: [
          `${variant === 'auto' ? 'Вы взялись за свою книгу, и в студии включилась бесплатная неделя Pro.' : 'Вы включили бесплатную неделю Pro.'} Она действует до ${date}. Карта не нужна, в конце ничего не спишется.`,
          'Всю неделю можно добавлять сколько угодно книг, героев, событий и статей энциклопедии, а рукопись скачивать в DOCX, EPUB, FB2 и PDF.',
          'Когда неделя закончится, всё написанное останется. Накануне напомним, что изменится.',
        ],
      };
    case 'trial_ending': {
      const time = new Date(ends_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: MSK });
      return {
        subject: `Неделя Pro закончится ${date}`,
        title: 'Неделя Pro подходит к концу',
        lines: [
          `Бесплатная неделя Pro закончится ${date} в ${time} по Москве. Ничего не спишется: карту вы не привязывали.`,
          `Книги и всё, что вы в них написали, останутся. ${FREE_EXPORT}`,
          'Если рукопись нужна в DOCX, EPUB, FB2 или PDF, скачайте её до этого времени: потом эти форматы будут только на Pro.',
          `Новое можно будет добавлять ${FREE_LIMITS} Всё, что уже создано сверх этого, сохранится.`,
          `${VERSIONS} будет только на Pro.`,
        ],
      };
    }
    case 'renewal_cancelled':
      return {
        subject: `Автопродление отключено, Pro до ${date}`,
        title: 'Автопродление отключено',
        lines: [
          'Вы отключили автопродление Pro. Новых списаний не будет.',
          `Оплаченный доступ сохранится до ${date}. Потом студия перейдёт на бесплатный план, а книги и всё написанное останутся.`,
          'Автопродление можно вернуть до этой даты: «Настройки → Подписка → Возобновить подписку».',
        ],
      };
    case 'pro_ended':
      return {
        subject: variant === 'cancelled' ? 'Подписка Pro отменена, книги на месте' : 'Pro закончился, книги на месте',
        title: variant === 'cancelled' ? 'Подписка отменена' : 'Pro закончился',
        lines: [
          variant === 'cancelled'
            ? 'Вы отменили подписку Pro. Новых списаний не будет.'
            : variant === 'declined'
              ? 'Продлить Pro не получилось: банк отклонил оплату. Студия перешла на бесплатный план.'
              : `Оплаченный период Pro закончился ${date}, и студия перешла на бесплатный план.`,
          `Книги и всё, что вы в них написали, остались. ${FREE_EXPORT}`,
          `Новое можно добавлять ${FREE_LIMITS} Всё, что уже создано сверх этого, сохранилось.`,
          `${VERSIONS} только на Pro.`,
        ],
      };
  }
}

export function serviceLetterEmail(row: ServiceLetter, now: Date = new Date()): { subject: string; html: string; plaintext: string } {
  const { subject, title, lines, button = 'Открыть студию' } = content(row, now);
  const note = row.letter === 'renewal_cancelled'
    ? 'Если вы этого не делали, напишите на support@avtorstudio.com'
    : row.letter === 'welcome'
      ? 'Если вы не регистрировались в студии, напишите на support@avtorstudio.com'
      : 'Это сообщение о вашем аккаунте. Вопросы: support@avtorstudio.com';
  return {
    subject,
    html: emailLayout({
      title,
      paragraphs: lines.map(escapeHtml),
      button: { label: button, href: 'https://avtorstudio.com/books' },
      note,
    }),
    plaintext: [...lines, '', `${button}: https://avtorstudio.com/books`, note].join('\n'),
  };
}
