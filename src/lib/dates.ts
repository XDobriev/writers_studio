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
