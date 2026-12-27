/** Адрес для ссылки из того, что набрал автор: почта получает `mailto:`, сайт без протокола — `https://`. */
export function linkHref(typed: string): string {
  const text = typed.trim();
  if (/^(https?:\/\/|mailto:|tel:)/i.test(text)) return text;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(text)) return `mailto:${text}`;
  return `https://${text}`;
}
