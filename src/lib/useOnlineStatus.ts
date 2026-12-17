import { useState, useEffect } from 'react';

/** Браузер сообщает, что сети нет. Вне браузера (SSR, тесты без navigator) считаем, что сеть есть. */
export function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

// Сообщения fetch в Chrome, Firefox, Safari и Node; supabase-js кладёт их в error.message.
const FETCH_FAILED = /failed to fetch|networkerror|network request failed|load failed|fetch failed/i;

/**
 * Запрос не дошёл до сервера: браузер без сети ИЛИ сам fetch упал, хотя `navigator.onLine`
 * ещё true (капризный Wi-Fi, мобильная сеть). Ответ сервера с кодом (RLS, валидация,
 * таймаут Postgres) сбоем сети не считается.
 */
export function isNetworkFailure(err: unknown): boolean {
  if (isNavigatorOffline()) return true;
  if (!err || typeof err !== 'object') return false;
  const { message, code } = err as { message?: unknown; code?: unknown };
  if (typeof code === 'string' && code !== '') return false;
  return typeof message === 'string' && FETCH_FAILED.test(message);
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  useEffect(() => {
    const up = () => setIsOnline(true);
    const down = () => setIsOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  return isOnline;
}

/** Вместо «Загрузка…», когда запрос стоит на паузе без сети: ответа не будет, пока связь не вернётся. */
export const NOT_LOADED_OFFLINE = 'Нет сети — появится после подключения.';
