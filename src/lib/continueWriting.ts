import { calendarDaysSince, formatDay } from './dates';
import { plural } from './i18n';

/** Прогноз «завершение через N дней» показывается, только если он не дальше года. */
const FORECAST_MAX_DAYS = 365;
/** … и только если за последние 7 дней автор писал хотя бы столько дней: темп уже «установился». */
const FORECAST_MIN_WRITING_DAYS = 3;

const WORDS_PER_PAGE = 250;

/** Глава с самой свежей правкой на сервере. Равные даты (пакетная перенумерация) — по порядку списка. */
function latest<T extends { updated_at: string }>(chapters: readonly T[]): T | null {
  let best: T | null = null;
  for (const chapter of chapters) {
    if (!best || Date.parse(chapter.updated_at) > Date.parse(best.updated_at)) best = chapter;
  }
  return best;
}

/**
 * Глава, с которой автору проще всего продолжить: где он последний раз набирал текст на этом устройстве
 * (`typed`, F-32), а если позже писали в другой — та. `updated_at` двигают и смена статуса, и нумерация,
 * поэтому «писали» значит, что изменилось и число слов, а отсчёт идёт от записи набранного здесь (`at`). Даты
 * сравниваются только серверные: часы устройства могут врать. На этом устройстве ещё не набирали — глава
 * с самой свежей правкой.
 */
export function pickContinueChapter<T extends { id: string; words: number; updated_at: string }>(
  chapters: readonly T[],
  typed?: { key: string; words: Record<string, number>; at?: string },
): T | null {
  const here = typed && chapters.find((c) => c.id === typed.key);
  if (!here) return latest(chapters);
  const since = Date.parse(typed.at ?? here.updated_at);
  return latest(chapters.filter((c) =>
    c.id !== here.id && c.words !== (typed.words[c.id] ?? 0) && Date.parse(c.updated_at) > since)) ?? here;
}

/** «сегодня в 22:14», «вчера в 22:14», «3 дня назад», «12 дек», «12 дек 2025» — по местному календарю, не по UTC. */
export function describeLastEdit(updatedAt: string, now: Date = new Date()): string {
  const edited = new Date(updatedAt);
  const daysAgo = calendarDaysSince(updatedAt, now);
  const time = edited.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (daysAgo === 0) return `сегодня в ${time}`;
  if (daysAgo === 1) return `вчера в ${time}`;
  if (daysAgo < 7) return `${daysAgo} ${plural(daysAgo, 'день', 'дня', 'дней')} назад`;
  return formatDay(updatedAt, 'short', now).replace('.', '');
}

/** Слова и число пишущих дней за последние 7 прошедших дней (ячейки из `computeActivityData`). */
export function lastWeekWriting(cells: ReadonlyArray<{ delta: number; future: boolean }>): { words: number; days: number } {
  const last7 = cells.filter((c) => !c.future).slice(-7);
  return {
    words: last7.reduce((sum, c) => sum + c.delta, 0),
    days: last7.filter((c) => c.delta > 0).length,
  };
}

/** Через сколько дней будет цель при текущем темпе, или `null`, когда цифра ничего не значит. */
export function forecastDays(wordsLeft: number, avg7: number, writingDays: number): number | null {
  const pace = Math.round(avg7);
  if (wordsLeft <= 0 || pace <= 0 || writingDays < FORECAST_MIN_WRITING_DAYS) return null;
  const days = Math.ceil(wordsLeft / pace);
  return days <= FORECAST_MAX_DAYS ? days : null;
}

/** Сколько слов в день автор написал в книге сам: текст импортированной рукописи не в счёт. `null` — показывать нечего. */
export function averagePace(words: number, importedWords: number, days: number): number | null {
  const pace = Math.round((words - importedWords) / days);
  return pace > 0 ? pace : null;
}

/**
 * Цель книги из поля ввода: «70.000», «70,000» и «70 000 слов» — это 70 000, а не 70.
 * Длиннее семи цифр — опечатка, а слишком большое число база не принимает. Пусто — `null`.
 */
export function parseBookGoal(text: string): number | null {
  const digits = text.replace(/\D/g, '').slice(0, 7);
  return digits ? Number(digits) : null;
}

/** Процент цели для полки и обзора: перевыполнение видно (113%), а 100% появляется, только когда цель достигнута. */
export function goalPercent(words: number, goal: number): number {
  if (goal <= 0) return 0;
  const percent = Math.round((words / goal) * 100);
  return words < goal ? Math.min(99, percent) : percent;
}

/** Объём в страницах А4 для карточки «Время чтения»; «≈ 0 страниц» не показываем. */
export function pagesLabel(words: number): string {
  if (words <= 0) return 'нет текста';
  const pages = Math.round(words / WORDS_PER_PAGE);
  return pages < 1 ? 'меньше страницы' : `≈ ${pages} ${plural(pages, 'страница', 'страницы', 'страниц')} А4`;
}
