// Мягкие переносы существуют только как виджеты Hyphenation: вычищаем их при
// вставке, загрузке и сохранении, чтобы в документ они не попадали.
export function stripSoftHyphensFromText(text: string): string {
  return text.replace(/\u00AD/g, '');
}

export function stripSoftHyphensFromHtml(html: string): string {
  return html.replace(/\u00AD|&shy;|&#0*173;|&#x0*ad;/gi, '');
}
