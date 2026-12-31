import * as Sentry from './monitoring';
import { translateAuthError } from './authErrors';

// Текст ошибки для пользователя. Сырые сообщения Postgres/PostgREST/fetch
// («[books] new row violates row-level security policy», «Failed to fetch»)
// в интерфейс не попадают — вместо них понятная фраза, а оригинал уходит в Sentry.

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_network|timeout/i;
// Запрос дошёл, но база не успела: интернет автора ни при чём (57014 и 55P03 — Postgres, PGRST003 — очередь PostgREST).
const SERVER_TIMEOUT_CODES = new Set(['57014', '55P03', 'PGRST003']);
const SERVER_TIMEOUT = /statement timeout|lock timeout|upstream request timeout/i;
// Часть экранов переводит ошибку прямо при отрисовке: без этого один сбой ушёл бы в Sentry с каждой перерисовкой.
const reported = new WeakSet<object>();
const FALLBACK = 'Не удалось выполнить действие. Попробуйте ещё раз.';

/** getBook бросает NOT_FOUND, когда строки нет: книгу удалили или у соавтора отозвали доступ; PGRST116 — то же от PostgREST. */
export function isBookNotFound(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === 'NOT_FOUND' || code === 'PGRST116';
}

/** Данных нет, и загрузка уже срывалась. `isLoadingError` гаснет на время повтора, и сообщение о сбое пропадало бы раньше ответа. */
export function failedToLoad(query: { data?: unknown; errorUpdateCount: number }): boolean {
  return query.data === undefined && query.errorUpdateCount > 0;
}

/** Сервер временно не справился: тот же запрос стоит повторить. */
export function isServerTimeout(err: unknown): boolean {
  const { message, code } = rawMessage(err);
  return (code !== undefined && SERVER_TIMEOUT_CODES.has(code)) || SERVER_TIMEOUT.test(message);
}

function rawMessage(err: unknown): { message: string; code?: string } {
  if (typeof err === 'string') return { message: err };
  if (err && typeof err === 'object') {
    const o = err as { message?: unknown; code?: unknown };
    return {
      message: typeof o.message === 'string' ? o.message : '',
      code: typeof o.code === 'string' ? o.code : undefined,
    };
  }
  return { message: '' };
}

/** Каждую ошибку — один раз. Строку запомнить нельзя, она уходит при каждом вызове. */
function report(err: unknown, message: string, code: string | undefined) {
  const known = typeof err === 'object' && err !== null;
  if (!message || (known && reported.has(err))) return;
  if (known) reported.add(err);
  Sentry.captureMessage(`user-facing error: ${message}`, { level: 'warning', extra: { code } });
}

export function toUserMessage(err: unknown, fallback = FALLBACK): string {
  const { message, code } = rawMessage(err);
  const translatedAuth = translateAuthError(message);
  if (translatedAuth !== message) return translatedAuth;

  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (!offline && isServerTimeout(err)) {
    report(err, message, code);
    return 'Сервер не успел ответить. Попробуйте ещё раз через минуту.';
  }
  if (offline || NETWORK.test(message)) {
    return 'Нет соединения с сервером. Проверьте интернет и повторите.';
  }
  if (message.includes('plan_limit')) return 'Достигнут лимит бесплатного тарифа. Перейдите на Pro, чтобы продолжить.';
  if (code === 'PGRST301' || /jwt expired|invalid jwt|session/i.test(message)) {
    return 'Сессия истекла. Обновите страницу и войдите снова.';
  }
  if (code === '42501' || /row-level security|permission denied/i.test(message)) {
    return 'Нет доступа к этим данным. Обновите страницу — возможно, вы вошли в другой аккаунт.';
  }
  if (code === '23505' || /duplicate key/i.test(message)) return 'Такая запись уже существует.';
  if (code === 'PGRST116' || /0 rows|not found/i.test(message)) return 'Запись не найдена — возможно, её уже удалили.';

  // Сообщение уже на русском и без технического префикса — показываем как есть.
  if (message && /[а-яё]/i.test(message) && !message.startsWith('[')) return message;

  report(err, message, code);
  return fallback;
}
