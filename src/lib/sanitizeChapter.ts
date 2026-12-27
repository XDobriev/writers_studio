import DOMPurify from 'dompurify';

// Только то, что создаёт редактор глав (src/lib/editorSchema.ts). Своё оформление страницы,
// формы и чужие классы в тексте главы не нужны.
const TAGS = [
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr', 'br',
  'strong', 'b', 'em', 'i', 's', 'strike', 'del', 'u', 'span', 'mark', 'a', 'sub', 'sup', 'img',
  'div', 'label', 'input',
];
const ATTRS = [
  'href', 'rel', 'title', 'src', 'alt', 'width', 'height', 'start', 'style', 'type', 'checked',
  'data-type', 'data-checked', 'data-color',
];
// Выравнивание, цвет и заливка — всё, что редактор пишет в style.
const STYLES = ['text-align', 'color', 'background-color'];

/**
 * HTML главы для показа только на чтение и для выгрузки в HTML, PDF и EPUB.
 * `checkboxes: false` — в книге отметки списка задач не нужны, остаётся только текст пунктов.
 */
export function sanitizeChapterHtml(html: string, options: { checkboxes?: boolean } = {}): string {
  const fragment = sanitizeChapterFragment(html, options);
  const box = fragment.ownerDocument.createElement('div');
  box.append(fragment);
  return box.innerHTML;
}

/** Читателю показать нечего: ни слова, ни картинки, ни разделителя (HTML — после `sanitizeChapterHtml`). */
export function isBlankChapterHtml(html: string): boolean {
  return !/<(img|hr)\b/.test(html) && !html.replace(/<[^>]*>|&nbsp;/g, '').trim();
}

/** То же, но узлами: EPUB дальше правит их и сериализует в XHTML. */
export function sanitizeChapterFragment(html: string, { checkboxes = true } = {}): DocumentFragment {
  const fragment = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRS,
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  // Пустая глава вместо ошибки означала бы потерю текста в выгрузке.
  if (!fragment) throw new Error('Не удалось разобрать текст главы');

  for (const el of fragment.querySelectorAll<HTMLElement>('[style]')) {
    const kept = STYLES
      .map((name) => [name, el.style.getPropertyValue(name)])
      .filter(([, value]) => value);
    el.removeAttribute('style');
    for (const [name, value] of kept) el.style.setProperty(name, value);
  }
  // Из полей ввода остаются только отметки списка задач, и те без возможности нажать.
  for (const input of fragment.querySelectorAll('input')) {
    if (checkboxes && input.getAttribute('type') === 'checkbox') input.setAttribute('disabled', '');
    else input.remove();
  }
  if (!checkboxes) {
    for (const label of fragment.querySelectorAll('label')) label.replaceWith(...label.childNodes);
  }

  return fragment;
}
