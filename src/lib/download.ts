// Отдельно от export.ts: публичным страницам не нужен весь экспорт книги.
export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Safari на iPhone читает файл после ответа на «Загрузить?»: рано отозванный адрес срывает скачивание.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
