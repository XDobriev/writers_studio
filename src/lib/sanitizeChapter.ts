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

/** HTML главы для показа только на чтение. */
export function sanitizeChapterHtml(html: string): string {
  const fragment = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRS,
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  // По типам фрагмента может не быть: тогда не показываем ничего, а не исходную разметку.
  if (!fragment) return '';

  for (const el of fragment.querySelectorAll<HTMLElement>('[style]')) {
    const kept = STYLES
      .map((name) => [name, el.style.getPropertyValue(name)])
      .filter(([, value]) => value);
    el.removeAttribute('style');
    for (const [name, value] of kept) el.style.setProperty(name, value);
  }
  // Из полей ввода остаются только отметки списка задач, и те без возможности нажать.
  for (const input of fragment.querySelectorAll('input')) {
    if (input.getAttribute('type') === 'checkbox') input.setAttribute('disabled', '');
    else input.remove();
  }

  const box = fragment.ownerDocument.createElement('div');
  box.append(fragment);
  return box.innerHTML;
}
