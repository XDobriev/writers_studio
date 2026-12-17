// Картинки импортируемой рукописи. Парсеры кладут в HTML `<img data-import-id="…">` без src,
// а байты — в ImportImages; при создании книги файлы уходят в Storage (chapterImages.ts),
// и метка заменяется на public URL. Так в главу не попадает base64.

interface ImportImage {
  bytes: Uint8Array;
  mime: string;
}

export type ImportImages = Map<string, ImportImage>;

export const IMPORT_IMAGE_ATTR = 'data-import-id';

const IMG_TAG_RE = /<img\b[^>]*?\sdata-import-id="([^"]+)"[^>]*>/g;
const ALT_ATTR_RE = /\salt="([^"]*)"/;

/** Длина поля «Описание картинки» в редакторе (`ImageAltField`). */
const MAX_ALT_LENGTH = 300;
const FILE_NAME_RE = /\.(jpe?g|png|gif|webp|bmp|tiff?|svg|wmf|emf)$/i;
// Подписи, которые программы ставят сами: Word — «Picture 1» / «Рисунок 1», вёрстка — «image».
const GENERIC_ALT_RE = /^(image|img|picture|pic|photo|рисунок|изображение|картинка|фото)[\s_-]*\d*$/i;

/**
 * Описание картинки из исходного файла. Имя файла и служебные подписи («Picture 1») — не описание:
 * их читал бы программа чтения с экрана вместо картинки, и в экспорте они остались бы мусором.
 */
export function cleanImportAlt(raw: string | null | undefined): string {
  const alt = (raw ?? '').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!alt || FILE_NAME_RE.test(alt) || GENERIC_ALT_RE.test(alt)) return '';
  return alt.slice(0, MAX_ALT_LENGTH).trim();
}

export function referencedImageIds(html: string): string[] {
  return Array.from(html.matchAll(IMG_TAG_RE), (m) => m[1]);
}

/** Метка → `<img src alt>`; картинка без URL (не загрузилась) — убирается. */
export function rewriteImportImages(html: string, urlById: Map<string, string>): string {
  return html.replace(IMG_TAG_RE, (tag, id: string) => {
    const url = urlById.get(id);
    if (!url) return '';
    // Значение уже экранировано разборщиком или сериализатором: подставляем как есть.
    const alt = tag.match(ALT_ATTR_RE)?.[1];
    return `<img src="${url.replace(/"/g, '&quot;')}"${alt ? ` alt="${alt}"` : ''}>`;
  });
}

export function imageExtension(mime: string): string | null {
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/webp') return 'webp';
  return null;
}

export function mimeFromFileName(name: string): string | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  return null;
}
