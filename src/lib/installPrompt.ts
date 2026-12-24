// Установка Студии как приложения (PWA). Описание: docs/features/install.md.
// Chromium присылает `beforeinstallprompt`, и окно установки открывает кнопка. На iPhone и iPad
// такого события нет: там человек ставит приложение сам через «Поделиться».
import { useSyncExternalStore } from 'react';

const DISMISSED_KEY = 'as-install-card';

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

/** Как поставить Студию в этом браузере; null — предлагать нечего или незачем. */
export type InstallWay = 'prompt' | 'ios' | null;

let saved: InstallPromptEvent | null = null;
// Хранилище может не принять запись: крестик всё равно действует до перезагрузки вкладки.
let dismissedInMemory = false;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

function isDismissed(): boolean {
  if (dismissedInMemory) return true;
  try {
    return localStorage.getItem(DISMISSED_KEY) !== null;
  } catch {
    return false;
  }
}

function isIosBrowser(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // iPadOS представляется компьютером Mac, но у Mac нет сенсорного экрана.
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  // Встроенный браузер Telegram, VK и других приложений не пишет Safari: на экран «Домой» оттуда не добавить.
  if (!ios || !/Safari\//.test(userAgent)) return false;
  return (navigator as { standalone?: boolean }).standalone !== true;
}

function currentWay(): InstallWay {
  if (isDismissed()) return null;
  if (saved) return 'prompt';
  return isIosBrowser() ? 'ios' : null;
}

/** Подключать до рендера: событие приходит один раз и может опередить полку. */
export function listenForInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    // Иначе Chrome на Android показывает поверх страницы ещё и свою плашку.
    e.preventDefault();
    saved = e as InstallPromptEvent;
    notify();
  });
  // Приходит и тогда, когда установили из меню браузера.
  window.addEventListener('appinstalled', dismissInstall);
}

export function dismissInstall(): void {
  saved = null;
  dismissedInMemory = true;
  try { localStorage.setItem(DISMISSED_KEY, '1'); } catch { /* запомнили в памяти */ }
  notify();
}

/** Открывает окно установки браузера. Вызывать только по нажатию, иначе браузер откажет. */
export async function promptInstall(): Promise<void> {
  const event = saved;
  if (!event) return;
  // Событие одноразовое. Если человек передумает, браузер пришлёт новое при следующем открытии.
  saved = null;
  notify();
  try { await event.prompt(); } catch { /* окно уже показывали: предлагать больше нечего */ }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useInstallWay(): InstallWay {
  return useSyncExternalStore(subscribe, currentWay, () => null);
}
