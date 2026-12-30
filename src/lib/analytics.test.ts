// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://avtorstudio.com/"}
import { describe, it, expect, vi, beforeAll } from 'vitest';

type Call = unknown[];
const calls: Call[] = [];
/** Адрес последнего просмотра: его шлёт hit, а при входе на страницу с токеном и уходе с неё — init. */
const lastSentUrl = () => {
  const arg = calls[calls.length - 1][2];
  return typeof arg === 'string' ? arg : (arg as { url: string }).url;
};

beforeAll(() => {
  vi.stubEnv('PROD', true);
  window.ym = (...args: unknown[]) => { calls.push(args); };
});

describe('Метрика: просмотры страниц в SPA', async () => {
  const { setConsent, trackPageView, trackSignupTab, trackGoal } = await import('./analytics');

  it('до согласия ничего не шлёт', () => {
    trackPageView();
    trackGoal('cta_signup_hero');
    expect(calls).toEqual([]);
  });

  it('headless-браузер без метки webdriver не считается', () => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 HeadlessChrome/156.0.0.0 Safari/537.36');
    setConsent('accepted');
    agent.mockRestore();
    expect(calls).toEqual([]);
  });

  it('после согласия: init с текущим URL, переход → hit с referer, повтор того же URL не дублируется', () => {
    setConsent('accepted');
    expect(calls[0][1]).toBe('init');

    history.pushState({}, '', '/books');
    trackPageView();
    trackPageView();
    const hits = calls.filter((c) => c[1] === 'hit');
    expect(hits).toEqual([[109723861, 'hit', 'https://avtorstudio.com/books', { referer: 'https://avtorstudio.com/' }]]);
  });

  it('токен публичной ссылки маскируется', () => {
    history.pushState({}, '', '/share/abc123secret');
    trackPageView();
    expect(lastSentUrl()).toBe('https://avtorstudio.com/share/[token]');
    expect(JSON.stringify(calls)).not.toContain('abc123secret');
  });

  it('токен приглашения маскируется', () => {
    history.pushState({}, '', '/invite/inv123secret');
    trackPageView();
    expect(lastSentUrl()).toBe('https://avtorstudio.com/invite/[token]');
    expect(JSON.stringify(calls)).not.toContain('inv123secret');
  });

  it('временный Telegram state не попадает в hit и referer', () => {
    history.pushState({}, '', '/login?plan=pro&tg_state=secret-login-state');
    trackPageView();
    expect(lastSentUrl()).toBe('https://avtorstudio.com/login?plan=pro');
    history.pushState({}, '', '/books');
    trackPageView();
    expect(calls[calls.length - 1][2]).toMatchObject({ referrer: 'https://avtorstudio.com/login?plan=pro' });
    expect(JSON.stringify(calls)).not.toContain('secret-login-state');
  });

  // Яндекс обходит адреса, которые видел счётчик: токены и подпись платежа туда попадать не должны.
  it.each([
    ['/reset-password?token_hash=SECRET&type=recovery', '/reset-password'],
    ['/unsubscribe?token=SECRET', '/unsubscribe'],
    ['/confirm-email?token=SECRET', '/confirm-email'],
    ['/payment-success?OutSum=399&InvId=SECRET&Shp_user_id=SECRET&SignatureValue=SECRET', '/payment-success'],
    ['/login?tab=signup&id=SECRET&hash=SECRET', '/login?tab=signup'],
    ['/reset-password#access_token=SECRET&type=recovery', '/reset-password'],
  ])('лишнее из адреса не уходит: %s', (from, to) => {
    history.pushState({}, '', from);
    trackPageView();
    expect(lastSentUrl()).toBe(`https://avtorstudio.com${to}`);
    history.pushState({}, '', '/books');
    trackPageView();
    expect(JSON.stringify(calls)).not.toContain('SECRET');
  });

  it('рекламные метки и якорь остаются', () => {
    history.pushState({}, '', '/?utm_source=vk&utm_campaign=links&yclid=42#pricing');
    trackPageView();
    expect(calls[calls.length - 1][2]).toBe('https://avtorstudio.com/?utm_source=vk&utm_campaign=links&yclid=42#pricing');
  });

  it('адрес внутри демо виден отчётам, а те же параметры на других страницах — нет', () => {
    history.pushState({}, '', '/demo?view=map&loc=korna&utm_source=dzen&other=1');
    trackPageView();
    expect(lastSentUrl()).toBe('https://avtorstudio.com/demo?view=map&loc=korna&utm_source=dzen');
    history.pushState({}, '', '/import-docx?chapter=1&char=2&at=3');
    trackPageView();
    expect(lastSentUrl()).toBe('https://avtorstudio.com/import-docx');
  });

  it('цель с параметрами', () => {
    expect(trackGoal('demo_signup_click', { demo: { place: 'banner' } })).toBe(true);
    expect(calls[calls.length - 1]).toEqual([109723861, 'reachGoal', 'demo_signup_click', { demo: { place: 'banner' } }]);
  });

  it('вкладка регистрации: hit с tab=signup, хотя адрес не меняется', () => {
    history.pushState({}, '', '/login?plan=pro&tg_state=secret-tab-state');
    trackPageView();
    trackSignupTab();
    expect(calls[calls.length - 1][2]).toBe('https://avtorstudio.com/login?plan=pro&tab=signup');
    expect(location.search).toBe('?plan=pro&tg_state=secret-tab-state');
    expect(JSON.stringify(calls)).not.toContain('secret-tab-state');
  });

  // Вебвизор и карта кликов берут location.href сами, очистка адреса на них не действует.
  it('на странице с токеном запись останавливается, просмотр остаётся', async () => {
    vi.resetModules();
    history.pushState({}, '', '/login');
    const fresh = await import('./analytics');
    calls.length = 0;
    fresh.initAnalyticsIfConsented();
    expect(calls[0][2]).toMatchObject({ webvisor: true, clickmap: true, accurateTrackBounce: true, trackLinks: true });

    history.pushState({}, '', '/share/SECRET');
    fresh.trackPageView();
    expect(calls[1]).toEqual([109723861, 'destruct']);
    expect(calls[2][2]).toMatchObject({
      webvisor: false, clickmap: false, accurateTrackBounce: false, trackLinks: false,
      url: 'https://avtorstudio.com/share/[token]', referrer: 'https://avtorstudio.com/login',
    });
    history.pushState({}, '', '/books');
    fresh.trackPageView();
    expect(calls.slice(3).map((c) => c[1])).toEqual(['destruct', 'init']);
    expect(calls[4][2]).toMatchObject({ webvisor: true, clickmap: true, referrer: 'https://avtorstudio.com/share/[token]' });
    history.pushState({}, '', '/books/b1/editor?chapter=c1');
    fresh.trackPageView();
    expect(calls.slice(5).map((c) => c.slice(1, 3))).toEqual([['hit', 'https://avtorstudio.com/books/b1/editor']]);
    expect(JSON.stringify(calls)).not.toContain('SECRET');
  });

  // Остановка Вебвизора отправляет накопленное с адресом новой страницы, поэтому на входе он уже не нужен.
  it('пришли по приглашению: запись не включается и на странице входа', async () => {
    vi.resetModules();
    history.pushState({}, '', '/invite/SECRET');
    const fresh = await import('./analytics');
    localStorage.removeItem('cookie_consent_v1');
    fresh.initAnalyticsIfConsented();
    history.pushState({}, '', '/login');
    fresh.trackPageView();
    calls.length = 0;
    fresh.setConsent('accepted');
    history.pushState({}, '', '/invite/SECRET');
    fresh.trackPageView();
    history.pushState({}, '', '/books/b1');
    fresh.trackPageView();
    expect(calls.map((c) => c[1])).toEqual(['init', 'hit', 'hit']);
    expect(calls[0][2]).toMatchObject({ webvisor: false, clickmap: false });
    expect(JSON.stringify(calls)).not.toContain('SECRET');
  });

  it.each(['/share/SECRET', '/unsubscribe?token=SECRET', '/login#access_token=SECRET'])('открыли сразу адрес с токеном: %s', async (path) => {
    vi.resetModules();
    history.pushState({}, '', path);
    const fresh = await import('./analytics');
    calls.length = 0;
    fresh.initAnalyticsIfConsented();
    expect(calls).toHaveLength(1);
    expect(calls[0][2]).toMatchObject({ webvisor: false, clickmap: false, accurateTrackBounce: false, trackLinks: false });
    expect(JSON.stringify(calls)).not.toContain('SECRET');
  });

  // Яндекс и Facebook дописывают свою метку к обычному адресу: это не токен, такие визиты нужны в записи.
  it.each(['/?ysclid=m1abc', '/?etext=2202.x', '/?fbclid=x', '/?_openstat=x'])('переход из поиска или соцсети записывается: %s', async (path) => {
    vi.resetModules();
    history.pushState({}, '', path);
    const fresh = await import('./analytics');
    calls.length = 0;
    fresh.initAnalyticsIfConsented();
    expect(calls[0][2]).toMatchObject({ webvisor: true, clickmap: true, accurateTrackBounce: true, trackLinks: true });
  });

  it('цель кнопки: после согласия уходит reachGoal с её именем', () => {
    trackGoal('cta_signup_hero');
    expect(calls[calls.length - 1]).toEqual([109723861, 'reachGoal', 'cta_signup_hero']);
  });
});
