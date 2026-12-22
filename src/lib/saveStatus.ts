// Клавиша ручного сохранения и подпись статуса автосохранения.

import type { SaveState } from './chapters';
import { isOfflineStoragePersistent } from './offlineStore';

/**
 * Ctrl+S / ⌘+S: модификатор платформы, клавиша S по физическому коду или по символу
 * (латиница и «ы» русской раскладки), без Shift и Alt.
 */
export function isSaveShortcut(e: KeyboardEvent): boolean {
  const isMac = typeof navigator !== 'undefined' && (/mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent));
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const key = e.key?.toLowerCase();
  const isKeyS = e.code === 'KeyS' || key === 's' || key === 'ы';
  return mod && isKeyS && !e.shiftKey && !e.altKey;
}

const formatTime = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

/** Сети нет, а сохранение об этом молчит: править было нечего или всё уже отправлено. */
export function isQuietOffline(state: SaveState, online: boolean): boolean {
  return !online && (state === 'idle' || state === 'saved');
}

/** Подпись состояния сохранения в статусной плашке редактора. */
export function saveStatusLabel(
  state: SaveState,
  savedAt: Date | null = null,
  persistent: boolean = isOfflineStoragePersistent(),
  online = true,
): string {
  if (isQuietOffline(state, online)) return 'Офлайн';
  // Без локального хранилища «на устройстве» обещать нечего (L-32).
  if (state === 'offline' && !persistent) return 'Офлайн · только в этой вкладке';
  if (state === 'saving') return 'Сохранение…';
  if (state === 'offline') return savedAt ? `Сохранено локально · ${formatTime(savedAt)}` : 'Офлайн · на устройстве';
  if (state === 'error') return 'Изменения не отправлены';
  if (savedAt) return `Сохранено · ${formatTime(savedAt)}`;
  return 'Готов к работе';
}
