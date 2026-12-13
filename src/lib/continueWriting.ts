import { plural } from './i18n';

/** Прогноз «завершение через N дней» показывается, только если он не дальше года. */
export const FORECAST_MAX_DAYS = 365;
/** … и только если за последние 7 дней автор писал хотя бы столько дней: темп уже «установился». */
export const FORECAST_MIN_WRITING_DAYS = 3;

const WORDS_PER_PAGE = 250;

/**
 * Глава, с которой автору проще всего продолжить: с самой свежей правкой на сервере.
 * Серверная `updated_at` одинакова на всех устройствах (в отличие от записи в localStorage
 * о последней открытой главе). Равные даты (пакетная перенумерация) — по порядку списка.
 */
export function pickContinueChapter<T extends { updated_at: string }>(chapters: readonly T[]): T | null {
  let best: T | null = null;
  for (const chapter of chapters) {
    if (!best || Date.parse(chapter.updated_at) > Date.parse(best.updated_at)) best = chapter;
  }
  return best;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** «сегодня в 22:14», «вчера в 22:14», «3 дня назад», «12 дек» — по местному календарю, не по UTC. */
export function describeLastEdit(updatedAt: string, now: Date = new Date()): string {
  const edited = new Date(updatedAt);
  const daysAgo = Math.max(0, Math.round((startOfDay(now) - startOfDay(edited)) / 86_400_000));
  const time = edited.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (daysAgo === 0) return `сегодня в ${time}`;
  if (daysAgo === 1) return `вчера в ${time}`;
  if (daysAgo < 7) return `${daysAgo} ${plural(daysAgo, 'день', 'дня', 'дней')} назад`;
  return edited.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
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

/** Объём в страницах А4 для карточки «Время чтения»; «≈ 0 страниц» не показываем. */
export function pagesLabel(words: number): string {
  if (words <= 0) return 'нет текста';
  const pages = Math.round(words / WORDS_PER_PAGE);
  return pages < 1 ? 'меньше страницы' : `≈ ${pages} ${plural(pages, 'страница', 'страницы', 'страниц')} А4`;
}
