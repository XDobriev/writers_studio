import { useState, useEffect } from 'react';

/** Браузер сообщает, что сети нет. Вне браузера (SSR, тесты без navigator) считаем, что сеть есть. */
export function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

// Сообщения fetch в Chrome, Firefox, Safari и Node; supabase-js кладёт их в error.message.
const FETCH_FAILED = /failed to fetch|networkerror|network request failed|load failed|fetch failed/i;
// Формулировки прерванного fetch (браузер, PostgREST, DbError).
const ABORT_MESSAGE = /aborterror|the user aborted a request|signal is aborted|ns_binding_aborted|err_aborted/i;

// Неотменяемый сигнал выгрузки вкладки (работает и на мобильных, в отличие от beforeunload).
let pageHiding = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { pageHiding = true; });
  window.addEventListener('pageshow', () => { pageHiding = false; });
}

function hasServerCode(err: object): boolean {
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && code !== '';
}

/**
 * Запрос не дошёл до сервера: браузер без сети ИЛИ сам fetch упал, хотя `navigator.onLine`
 * ещё true (капризный Wi-Fi, мобильная сеть). Ответ сервера с кодом (RLS, валидация,
 * таймаут Postgres) сбоем сети не считается.
 */
export function isNetworkFailure(err: unknown): boolean {
  if (isNavigatorOffline()) return true;
  if (!err || typeof err !== 'object') return false;
  if (hasServerCode(err)) return false;
  const { message } = err as { message?: unknown };
  return typeof message === 'string' && FETCH_FAILED.test(message);
}

/**
 * Запрос прерван браузером (закрытие/перезагрузка вкладки, навигация): нативный `AbortError`,
 * обёртка PostgREST/`DbError` с пустым серверным `code` или транспортная ошибка во время `pagehide`.
 * Ответ сервера с непустым `code` (RLS `42501` и т.п.) и прикладные ошибки (`Error`) сюда не попадают.
 */
export function isRequestAborted(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (hasServerCode(err)) return false;
  const { name, message } = err as { name?: unknown; message?: unknown };
  if (name === 'AbortError') return true;
  if (typeof message === 'string' && ABORT_MESSAGE.test(message)) return true;
  if (pageHiding && (!(err instanceof Error) || name !== 'Error')) return true;
  return false;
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
