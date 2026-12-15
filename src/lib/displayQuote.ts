/** Цитата в «ёлочках»; свои внешние кавычки не удваиваются, вложенные не трогаются. */
export function displayQuote(quote: string): string {
  const text = quote.trim();
  return `«${/^[«"„].*[»"“]$/s.test(text) ? text.slice(1, -1) : text}»`;
}
