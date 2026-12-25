// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://avtorstudio.com/"}
import { describe, it, expect, vi, beforeAll } from 'vitest';

type Call = unknown[];
const calls: Call[] = [];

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
    const last = calls[calls.length - 1];
    expect(last[2]).toBe('https://avtorstudio.com/share/[token]');
    expect(JSON.stringify(calls)).not.toContain('abc123secret');
  });

  it('токен приглашения маскируется', () => {
    history.pushState({}, '', '/invite/inv123secret');
    trackPageView();
    const last = calls[calls.length - 1];
    expect(last[2]).toBe('https://avtorstudio.com/invite/[token]');
    expect(JSON.stringify(calls)).not.toContain('inv123secret');
  });

  it('временный Telegram state не попадает в hit и referer', () => {
    history.pushState({}, '', '/login?plan=pro&tg_state=secret-login-state');
    trackPageView();
    expect(calls[calls.length - 1][2]).toBe('https://avtorstudio.com/login?plan=pro');
    history.pushState({}, '', '/books');
    trackPageView();
    expect(calls[calls.length - 1][3]).toEqual({ referer: 'https://avtorstudio.com/login?plan=pro' });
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
    expect(calls[calls.length - 1][2]).toBe(`https://avtorstudio.com${to}`);
    history.pushState({}, '', '/books');
    trackPageView();
    expect(JSON.stringify(calls)).not.toContain('SECRET');
  });

  it('рекламные метки и якорь остаются', () => {
    history.pushState({}, '', '/?utm_source=vk&utm_campaign=links&yclid=42#pricing');
    trackPageView();
    expect(calls[calls.length - 1][2]).toBe('https://avtorstudio.com/?utm_source=vk&utm_campaign=links&yclid=42#pricing');
  });

  it('вкладка регистрации: hit с tab=signup, хотя адрес не меняется', () => {
    history.pushState({}, '', '/login?plan=pro&tg_state=secret-tab-state');
    trackPageView();
    trackSignupTab();
    expect(calls[calls.length - 1][2]).toBe('https://avtorstudio.com/login?plan=pro&tab=signup');
    expect(location.search).toBe('?plan=pro&tg_state=secret-tab-state');
    expect(JSON.stringify(calls)).not.toContain('secret-tab-state');
  });

  it('цель кнопки: после согласия уходит reachGoal с её именем', () => {
    trackGoal('cta_signup_hero');
    expect(calls[calls.length - 1]).toEqual([109723861, 'reachGoal', 'cta_signup_hero']);
  });
});
