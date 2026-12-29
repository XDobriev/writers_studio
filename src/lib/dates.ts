// Канонические функции работы с датами в локальной таймзоне пользователя.
// ВАЖНО: не использовать toISOString().slice(0,10) для «сегодня» — это даёт UTC-дату,
// из-за чего граница суток смещается на величину часового пояса (для МСК — на 3 часа).

// Локальная дата в формате YYYY-MM-DD.
// Собираем руками: toLocaleDateString создаёт Intl.DateTimeFormat на каждый вызов, а функция
// стоит в циклах по дням (heatmap, streak) — на слабом телефоне это сотни миллисекунд.
export function toLocalISODate(date: Date): string {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${String(date.getFullYear()).padStart(4, '0')}-${month < 10 ? '0' : ''}${month}-${day < 10 ? '0' : ''}${day}`;
}

// Сегодняшняя дата (локальная) в формате YYYY-MM-DD.
export function todayLocalISODate(): string {
  return toLocalISODate(new Date());
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Сколько календарных дней прошло по местному времени: вчера в 23:50 — это 1. Округление — на сутки в 23 и 25 часов. */
export function calendarDaysSince(iso: string, now: Date = new Date()): number {
  return Math.max(0, Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000));
}

/** «Дней в работе» на полке и в обзоре: сходится с подписью «с 20 декабря»; в день создания — 1. */
export function daysInWork(createdAt: string, now: Date = new Date()): number {
  return Math.max(1, calendarDaysSince(createdAt, now));
}

/** День для подписи: «22 ноября», а если год не текущий — «22 ноября 2025»: без него дату прочтут как недавнюю. */
export function formatDay(iso: string, month: 'short' | 'long' = 'short', now: Date = new Date()): string {
  const date = new Date(iso);
  const day = date.toLocaleDateString('ru-RU', { day: 'numeric', month });
  return date.getFullYear() === now.getFullYear() ? day : `${day} ${date.getFullYear()}`;
}
