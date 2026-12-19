// Ручное сохранение и подпись статуса автосохранения — одно место для Editor, Focus и Split.
// Тексты у экранов разные намеренно (у каждого свой тон и место на экране), но живут здесь.

import { useEffect, useRef } from 'react';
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

/** Ctrl+S / ⌘+S на странице: гасит системное «Сохранить страницу» и вызывает `onSave`. */
export function useSaveShortcut(onSave: () => void): void {
  const ref = useRef(onSave);
  ref.current = onSave;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isSaveShortcut(e)) return;
      e.preventDefault();
      ref.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

export type SaveLabelVariant = 'studio' | 'focus' | 'split';

export interface SaveLabel {
  text: string;
  /** Цвет подписи; задан только там, где подпись цветная (фокус-режим). */
  color?: string;
}

const formatTime = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

const FOCUS_LABELS: Record<SaveState, SaveLabel> = {
  idle:    { text: '',                    color: 'var(--ink-4)'    },
  saving:  { text: '● сохранение',        color: 'var(--accent-2)' },
  saved:   { text: '● сохранено',         color: 'var(--ok)'       },
  offline: { text: '● офлайн · на диске', color: 'var(--warn)'     },
  error:   { text: '● ошибка',            color: 'var(--danger)'   },
};

const SPLIT_LABELS: Record<SaveState, string> = {
  idle: 'автосохранение',
  saving: 'сохранение…',
  saved: '● обе панели сохранены',
  offline: '● офлайн · сохранено на устройстве',
  error: 'не сохранено — повтор автоматически',
};

const TAB_ONLY = 'офлайн · только в этой вкладке';

const QUIET_OFFLINE: Record<SaveLabelVariant, SaveLabel> = {
  studio: { text: 'Офлайн' },
  focus: { text: '● офлайн', color: 'var(--warn)' },
  split: { text: '● офлайн' },
};

/** Сети нет, а сохранение об этом молчит: править было нечего или всё уже отправлено. */
export function isQuietOffline(state: SaveState, online: boolean): boolean {
  return !online && (state === 'idle' || state === 'saved');
}

/** Подпись состояния сохранения: `studio` — статусная плашка редактора, `focus` — пилюля, `split` — строка статуса. */
export function saveStatusLabel(
  variant: SaveLabelVariant,
  state: SaveState,
  savedAt: Date | null = null,
  persistent: boolean = isOfflineStoragePersistent(),
  online = true,
): SaveLabel {
  if (isQuietOffline(state, online)) return QUIET_OFFLINE[variant];
  // Без локального хранилища «на устройстве» обещать нечего (L-32).
  if (state === 'offline' && !persistent) {
    if (variant === 'focus') return { text: `● ${TAB_ONLY}`, color: 'var(--warn)' };
    return { text: variant === 'split' ? `● ${TAB_ONLY}` : 'Офлайн · только в этой вкладке' };
  }
  if (variant === 'focus') return FOCUS_LABELS[state];
  if (variant === 'split') return { text: SPLIT_LABELS[state] };
  if (state === 'saving') return { text: 'Сохранение…' };
  if (state === 'offline') return { text: savedAt ? `Сохранено локально · ${formatTime(savedAt)}` : 'Офлайн · на устройстве' };
  if (state === 'error') return { text: 'Изменения не отправлены' };
  if (savedAt) return { text: `Сохранено · ${formatTime(savedAt)}` };
  return { text: 'Готов к работе' };
}
