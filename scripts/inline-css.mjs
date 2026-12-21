// Главный CSS — прямо в предотрисованной странице: без этого первый кадр ждёт отдельный
// запрос, который делит канал с сотнями килобайт JS (G-16).
const ENTRY_LINK = /<link rel="stylesheet"(?![^>]*media=)([^>]*href="(\/assets\/index-[\w-]+\.css)"[^>]*)>/;

export function inlineEntryStylesheet(html, readCss) {
  if (html.includes('<style data-inlined=')) return html;
  const match = html.match(ENTRY_LINK);
  if (!match) throw new Error('в странице не найден главный CSS (/assets/index-*.css)');
  const [link, attrs, href] = match;
  // Ссылка остаётся неблокирующей: по ней Vite узнаёт, что CSS уже есть, и не ждёт его перед чанком.
  // Замена функцией: в CSS встречается «$».
  return html.replace(link, () => `<style data-inlined="${href}">${readCss(href)}</style><link rel="stylesheet" media="not all"${attrs}>`);
}
