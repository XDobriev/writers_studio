// Рукопись, открытая в калькуляторе до входа: ждёт в этом браузере, пока человек регистрируется,
// и открывается в окне импорта на полке.
import { pendingStore } from './pendingStore';

const store = pendingStore<{ name: string; type: string; data: ArrayBuffer }>(
  'avtorstudio-pending', 'manuscript', 24 * 60 * 60 * 1000,
);

/** `false` — браузер не дал сохранить файл: после входа его придётся выбрать ещё раз. */
export async function savePendingManuscript(file: File): Promise<boolean> {
  try {
    return await store.save({ name: file.name, type: file.type, data: await file.arrayBuffer() });
  } catch {
    return false;
  }
}

export async function loadPendingManuscript(): Promise<File | null> {
  const record = await store.load();
  return record && new File([record.data], record.name, { type: record.type });
}

export const clearPendingManuscript = store.clear;
export const dropExpiredManuscript = store.dropExpired;
