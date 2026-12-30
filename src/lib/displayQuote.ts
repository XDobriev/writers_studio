/** Цитата в «ёлочках»; свои внешние кавычки не удваиваются, вложенные не трогаются. */
export function displayQuote(quote: string): string {
  const text = quote.trim();
  return `«${/^(?:«.*»|„[^„“"]*["“]|"[^"]*")$/s.test(text) ? text.slice(1, -1) : text}»`;
}

/** Вопрос перед удалением называет запись: похожих рядом много, а вернуть её нельзя. */
export function deleteQuestion(what: string, name = ''): string {
  const shown = quoteStart(name, 120);
  return `Удалить ${what}${shown ? ` «${shown}»` : ''}?\nЭто действие нельзя отменить.`;
}

/** Начало текста в одну строку: обрезает по слову без знака перед «…», слишком длинное слово — просто по длине. */
export function quoteStart(text: string, max: number): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()]; // по символам: эмодзи не режется пополам
  if (chars.length <= max) return chars.join('');
  const cut = chars.slice(0, max + 1).join('');
  const words = cut.slice(0, Math.max(cut.lastIndexOf(' '), 0)).replace(/[\s.,:;—–-]+$/, '');
  return `${words.length > max / 2 ? words : chars.slice(0, max).join('')}…`;
}
