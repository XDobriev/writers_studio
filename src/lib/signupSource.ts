// Откуда пришёл человек: запоминаем при первом заходе, сохраняем в профиль при регистрации.
// До ответа в баннере куки живёт в sessionStorage (одна вкладка), после «Принять» — в localStorage 30 дней,
// после «Отклонить» стирается и не собирается. Наружу не уходит: только в profiles.signup_source,
// и только после «Принять» (проверяют signUp и finishSocialSignIn в auth.tsx).
// Токены приглашений и общих ссылок не сохраняем: от адреса берётся только первый сегмент.

export type SignupSource = Partial<Record<'source' | 'medium' | 'campaign' | 'content' | 'referrer' | 'landing' | 'tz', string>>;

const KEY = 'signup_source';
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Возврат со входа или оплаты — не источник.
const SERVICE_HOSTS = /^(oauth\.telegram\.org|(id|login|oauth)\.vk\.(com|ru)|(.+\.)?robokassa\.(ru|com))$/;

function read(storage: Storage): SignupSource | null {
  try {
    const { at, ...source } = JSON.parse(storage.getItem(KEY) ?? 'null') as SignupSource & { at: number };
    return Date.now() - at < TTL_MS ? source : null;
  } catch {
    return null; // пусто, повреждено или хранилище недоступно
  }
}

function referrerHost(): string | undefined {
  try {
    const { hostname } = new URL(document.referrer);
    return !hostname || hostname === location.hostname || SERVICE_HOSTS.test(hostname) ? undefined : hostname.replace(/^www\./, '');
  } catch {
    return undefined;
  }
}

function isKnown(source: SignupSource): boolean {
  return Boolean(source.source || source.referrer || source.landing === '/share' || source.landing === '/invite');
}

/** Один раз за загрузку страницы. Первый известный источник не перезаписывается, прямой заход — уступает ему. */
export function captureSignupSource(cookiesAccepted: boolean): void {
  try {
    const params = new URLSearchParams(location.search);
    const utm = (name: string) => params.get(`utm_${name}`)?.trim().slice(0, 100) || undefined;
    const current: SignupSource = {
      source: utm('source'),
      medium: utm('medium'),
      campaign: utm('campaign'),
      content: utm('content'),
      referrer: referrerHost(),
      landing: `/${location.pathname.split('/')[1]}`,
    };
    const saved = read(sessionStorage) ?? read(localStorage);
    if (saved && (isKnown(saved) || !isKnown(current))) return;
    (cookiesAccepted ? localStorage : sessionStorage).setItem(KEY, JSON.stringify({ ...current, at: Date.now() }));
    if (cookiesAccepted) sessionStorage.removeItem(KEY);
  } catch { /* хранилище недоступно: источник останется неизвестным */ }
}

/** Ответ в баннере куки. */
export function applySourceConsent(accepted: boolean): void {
  try {
    const saved = sessionStorage.getItem(KEY);
    if (accepted && saved) localStorage.setItem(KEY, saved);
    if (!accepted) localStorage.removeItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch { /* хранилище недоступно */ }
}

export function getSignupSource(): SignupSource | null {
  let saved: SignupSource | null = null;
  try {
    saved = read(sessionStorage) ?? read(localStorage);
  } catch { /* хранилище недоступно */ }
  return saved && { ...saved, tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
