// Яндекс.Метрика — только после явного согласия в CookieBanner.
// Раньше счётчик стоял безусловно в index.html и работал даже после «Отклонить».
//
// Вебвизор включён, но приватное не записывается: всё содержимое защищённых маршрутов
// (/books/*, /admin, /dictionary, /payment-success) и /share/*, /invite/* обёрнуто в App.tsx в
// контейнер с классами ym-hide-content + ym-disable-keys (текст скрыт, нажатия клавиш
// не пишутся); порталы с текстом рукописи (hover-карточка персонажа, подсказки орфографии)
// помечены теми же классами. Отключать Вебвизор по маршруту в SPA ненадёжно: он
// инициализируется один раз и пишет всю сессию, включая переходы после входа.
// Исключение — адрес с токеном: Вебвизор, карта кликов и события счётчика берут location.href сами,
// мимо pageUrl(), поэтому на таких страницах остаются только просмотры и цели (startCounter).

import { applySourceConsent } from './signupSource';

const COUNTER_ID = 109723861;
const CONSENT_KEY = 'cookie_consent_v1';

type ConsentValue = 'accepted' | 'rejected';
type YmFn = ((...args: unknown[]) => void) & { a?: unknown[][]; l?: number };

declare global {
  interface Window {
    ym?: YmFn;
  }
}

let started = false;
/** Счётчик запущен с Вебвизором и картой кликов. */
let recording = false;
/**
 * Открыли ссылку-приглашение: после входа приложение вернёт на неё же. Останавливать запись в этот момент
 * поздно: Вебвизор отправляет накопленное уже с новым адресом. Поэтому до перезагрузки она не включается.
 */
let cameByInvite = false;
let lastUrl: string | null = null;

// Параметры, которые нужны отчётам: метки рекламы и поиска (ysclid Яндекс ставит на переходы из выдачи),
// цели по адресу и раздел демо.
const REPORTED_PARAM = /^(?:utm_\w+|yclid|ysclid|gclid|fbclid|etext|_openstat|plan|tab|view)$/;
// Адрес внутри демо (demoLinks.ts): глава, герой и место учебной книги. Секретов в них нет, а без этого
// списка ссылка из поста на карту или историю отношений выключала бы Вебвизор.
const DEMO_PARAM = /^(?:chapter|char|pair|at|loc|article)$/;
const isReported = (name: string, pathname: string) =>
  REPORTED_PARAM.test(name) || (/^\/demo\/?$/.test(pathname) && DEMO_PARAM.test(name));

// Ключ книги, токены входа и сброса пароля, подпись платежа не уходят в Метрику и referer: по адресам
// из счётчика потом ходит робот Яндекса. Список разрешающий, чтобы новый токен не утёк сам собой.
function pageUrl(): string {
  const url = new URL(location.href.replace(/\/(share|invite)\/[^/?#]+/, '/$1/[token]'));
  for (const name of new Set(url.searchParams.keys())) {
    if (!isReported(name, url.pathname)) url.searchParams.delete(name);
  }
  // Supabase возвращает сессию в якоре (#access_token=…); обычный якорь — имя раздела без «=».
  if (url.hash.includes('=')) url.hash = '';
  return url.href;
}

// В адресе есть то, чего счётчику видеть нельзя. Параметры внутри книги (?chapter=…) — не токены:
// без входа по ним ничего не открыть, запись на этих страницах остаётся.
function hasToken(): boolean {
  const { pathname, search, hash } = location;
  if (/^\/(share|invite)\//.test(pathname) || hash.includes('=')) return true;
  return !pathname.startsWith('/books/') && [...new URLSearchParams(search).keys()].some((name) => !isReported(name, pathname));
}

const mayRecord = () => !cameByInvite && !hasToken();

// init считает только первую страницу; переходы внутри SPA Метрика сама не видит.
export function trackPageView(): void {
  // Пришли на страницу с токеном или ушли с неё: запись включается и выключается только перезапуском.
  if (started && window.ym && recording !== mayRecord()) {
    window.ym(COUNTER_ID, 'destruct');
    startCounter(window.ym);
    return;
  }
  sendHit(pageUrl());
}

// Вкладка регистрации открывается без смены адреса, а цель в Метрике считает по URL.
export function trackSignupTab(): void {
  const url = new URL(pageUrl());
  url.searchParams.set('tab', 'signup');
  sendHit(url.href);
}

// Цель-событие: какая именно кнопка лендинга привела к шагу. Сам переход (/login?tab=signup, /demo)
// Метрика видит по адресу, а место нажатия по адресу не определить. Без согласия не шлёт.
// Идентификатор цели нужно завести в Метрике (тип «JavaScript-событие»), иначе это лишь событие в отчёте.
// `params` видны в отчёте «Параметры визитов»; только значения из закрытых списков, не текст посетителя.
// Возвращает, ушло ли событие.
export function trackGoal(name: string, params?: Record<string, unknown>): boolean {
  if (!started || !window.ym) return false;
  window.ym(COUNTER_ID, 'reachGoal', name, ...(params ? [params] : []));
  return true;
}

function sendHit(url: string): void {
  if (!started || !window.ym || url === lastUrl) return;
  window.ym(COUNTER_ID, 'hit', url, { referer: lastUrl ?? document.referrer });
  lastUrl = url;
}

export function getConsent(): ConsentValue | null {
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === 'accepted' || v === 'rejected' ? v : null;
  } catch {
    return null;
  }
}

export function setConsent(value: ConsentValue): void {
  try { localStorage.setItem(CONSENT_KEY, value); } catch { /* приватный режим */ }
  applySourceConsent(value === 'accepted');
  if (value === 'accepted') startAnalytics();
  else if (started) stopAnalytics();
}

// Загруженный tag.js не выгрузить — стираем его куки и перезагружаем страницу без счётчика.
function stopAnalytics(): void {
  for (const c of document.cookie.split(';')) {
    const name = c.split('=')[0].trim();
    if (!name.startsWith('_ym')) continue;
    for (const domain of ['', `; domain=${location.hostname}`, `; domain=.${location.hostname}`]) {
      document.cookie = `${name}=; max-age=0; path=/${domain}`;
    }
  }
  location.reload();
}

export function initAnalyticsIfConsented(): void {
  cameByInvite = location.pathname.startsWith('/invite/');
  if (getConsent() === 'accepted') startAnalytics();
}

// Не считаем: dev-сборку, локальный превью, headless-браузеры (пререндер, visual-check,
// e2e — у них navigator.webdriver === true; при управлении через CDP метки нет, выдаёт user agent).
function canRun(): boolean {
  if (!import.meta.env.PROD) return false;
  if (typeof window === 'undefined' || navigator.webdriver || navigator.userAgent.includes('HeadlessChrome')) return false;
  const host = location.hostname;
  return host !== 'localhost' && host !== '127.0.0.1';
}

function startAnalytics(): void {
  if (started || !canRun()) return;
  started = true;

  const queue: YmFn = (...args: unknown[]) => {
    (queue.a = queue.a || []).push(args);
  };
  queue.l = Date.now();
  const ym = window.ym || queue;
  window.ym = ym;

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://mc.yandex.ru/metrika/tag.js?id=${COUNTER_ID}`;
  document.head.appendChild(script);

  startCounter(ym);
}

function startCounter(ym: YmFn): void {
  const referrer = lastUrl ?? document.referrer;
  lastUrl = pageUrl();
  recording = mayRecord();
  ym(COUNTER_ID, 'init', {
    ssr: true,
    webvisor: recording,
    clickmap: recording,
    ecommerce: 'dataLayer',
    referrer,
    url: lastUrl,
    accurateTrackBounce: recording,
    trackLinks: recording,
  });
}
