// Яндекс.Метрика — только после явного согласия в CookieBanner.
// Раньше счётчик стоял безусловно в index.html и работал даже после «Отклонить».
//
// Вебвизор включён, но приватное не записывается: всё содержимое защищённых маршрутов
// (/books/*, /admin, /dictionary, /payment-success) и /share/*, /invite/* обёрнуто в App.tsx в
// контейнер с классами ym-hide-content + ym-disable-keys (текст скрыт, нажатия клавиш
// не пишутся); порталы с текстом рукописи (hover-карточка персонажа, подсказки орфографии)
// помечены теми же классами. Отключать Вебвизор по маршруту в SPA ненадёжно: он
// инициализируется один раз и пишет всю сессию, включая переходы после входа.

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
let lastUrl: string | null = null;

// Параметры, которые нужны отчётам: рекламные метки, цели по адресу и раздел демо.
const REPORTED_PARAM = /^(?:utm_\w+|yclid|gclid|plan|tab|view)$/;

// Ключ книги, токены входа и сброса пароля, подпись платежа не уходят в Метрику и referer: по адресам
// из счётчика потом ходит робот Яндекса. Список разрешающий, чтобы новый токен не утёк сам собой.
function pageUrl(): string {
  const url = new URL(location.href.replace(/\/(share|invite)\/[^/?#]+/, '/$1/[token]'));
  for (const name of new Set(url.searchParams.keys())) {
    if (!REPORTED_PARAM.test(name)) url.searchParams.delete(name);
  }
  // Supabase возвращает сессию в якоре (#access_token=…); обычный якорь — имя раздела без «=».
  if (url.hash.includes('=')) url.hash = '';
  return url.href;
}

// init считает только первую страницу; переходы внутри SPA Метрика сама не видит.
export function trackPageView(): void {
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
export function trackGoal(name: string): void {
  if (!started || !window.ym) return;
  window.ym(COUNTER_ID, 'reachGoal', name);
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
  if (getConsent() === 'accepted') startAnalytics();
}

// Не считаем: dev-сборку, локальный превью, headless-браузеры (пререндер, visual-check,
// e2e — у них navigator.webdriver === true).
function canRun(): boolean {
  if (!import.meta.env.PROD) return false;
  if (typeof window === 'undefined' || navigator.webdriver) return false;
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

  ym(COUNTER_ID, 'init', {
    ssr: true,
    webvisor: true,
    clickmap: true,
    ecommerce: 'dataLayer',
    referrer: document.referrer,
    url: lastUrl = pageUrl(),
    accurateTrackBounce: true,
    trackLinks: true,
  });
}
