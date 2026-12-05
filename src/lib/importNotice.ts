// Сообщение «картинки не перенеслись»: переживает переход из импорта в редактор и перезагрузку
// вкладки, пока автор его не закроет. Хранится только счётчик, в sessionStorage под id книги.

const key = (bookId: string) => `import-skipped-images:${bookId}`;

export function saveImportNotice(bookId: string, skipped: number): void {
  if (skipped <= 0) return;
  try { sessionStorage.setItem(key(bookId), String(skipped)); } catch { /* хранилище недоступно */ }
}

export function readImportNotice(bookId: string): string | null {
  try {
    const skipped = Number(sessionStorage.getItem(key(bookId)));
    return skipped > 0 ? `При импорте не перенеслось картинок: ${skipped}. Сверьте книгу с исходным файлом.` : null;
  } catch {
    return null;
  }
}

export function clearImportNotice(bookId: string): void {
  try { sessionStorage.removeItem(key(bookId)); } catch { /* хранилище недоступно */ }
}
