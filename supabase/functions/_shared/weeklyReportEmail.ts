// Недельный отчёт (#21 в docs/email-map.md). Отправляет weekly-report. Чистый модуль.
import { escapeHtml } from './crypto.ts';
import { emailLayout, emailLink } from './emailLayout.ts';

export type WeeklyStats = {
  name: string;
  wordsWeek: number;
  /** Дней из последних 7 (МСК), когда написано больше 0 слов. */
  activeDays: number;
  /** Дней подряд с текстом, считая назад от сегодня (или вчера, если сегодня ещё не писал). */
  streak: number;
  /** Книга, в которой за неделю написано больше всего. */
  bookTitle: string | null;
  dailyGoal: number | null;
  /** Дней недели, когда в этой книге выполнена дневная цель. */
  goalDays: number;
};

export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// Неразрывный пробел не нужен: в теме письма он виден как обычный.
const num = (n: number) => n.toLocaleString('ru-RU').replace(/\s/g, ' ');

function lines(s: WeeklyStats, html: boolean): string[] {
  const esc = html ? escapeHtml : (x: string) => x;
  const strong = (x: string) => (html ? `<strong>${x}</strong>` : x);
  const out = [
    `За эту неделю вы написали ${strong(`${num(s.wordsWeek)} ${plural(s.wordsWeek, 'слово', 'слова', 'слов')}`)}.`,
    `Дней с текстом: ${s.activeDays} из 7.`,
  ];
  if (s.streak >= 2) out.push(`Серия: ${s.streak} ${plural(s.streak, 'день', 'дня', 'дней')} подряд.`);
  if (s.bookTitle && s.dailyGoal && s.dailyGoal > 0) {
    out.push(`«${esc(s.bookTitle)}»: цель ${num(s.dailyGoal)} ${plural(s.dailyGoal, 'слово', 'слова', 'слов')} в день выполнена в ${s.goalDays} ${plural(s.goalDays, 'дне', 'днях', 'днях')} из 7.`);
  }
  return out;
}

export function weeklyReportEmail(s: WeeklyStats, unsubscribeUrl: string): { subject: string; html: string; plaintext: string } {
  return {
    subject: `Неделя в студии: ${num(s.wordsWeek)} ${plural(s.wordsWeek, 'слово', 'слова', 'слов')}`,
    html: emailLayout({
      paragraphs: [`${escapeHtml(s.name)},`, ...lines(s, true), 'Следующая неделя начинается с одного абзаца.'],
      button: { label: 'Продолжить →', href: 'https://avtorstudio.com/books' },
      note: '— Хамзат, автор студии<br><br>' + emailLink(unsubscribeUrl, 'Отписаться от писем'),
    }),
    plaintext: [
      `${s.name},`,
      '',
      ...lines(s, false),
      '',
      'Следующая неделя начинается с одного абзаца.',
      '',
      'Продолжить: https://avtorstudio.com/books',
      '',
      '— Хамзат, автор студии',
      '',
      `Отписаться от писем: ${unsubscribeUrl}`,
    ].join('\n'),
  };
}
