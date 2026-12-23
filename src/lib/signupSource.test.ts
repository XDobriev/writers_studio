// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://avtorstudio.com/"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applySourceConsent, captureSignupSource, getSignupSource } from './signupSource';

function visit(path: string, referrer = '') {
  history.replaceState({}, '', path);
  Object.defineProperty(document, 'referrer', { value: referrer, configurable: true });
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

describe('источник регистрации', () => {
  it('берёт метки, домен и только раздел сайта: токены и параметры не сохраняются', () => {
    visit('/share/secret-token?utm_source=vk&utm_medium=cpc&utm_campaign=word&utm_content=clip-1&utm_term=x&email=a@b.c', 'https://www.example.com/private?q=1');
    captureSignupSource(false);
    expect(getSignupSource()).toEqual({
      source: 'vk', medium: 'cpc', campaign: 'word', content: 'clip-1', referrer: 'example.com', landing: '/share',
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(sessionStorage.getItem('signup_source')).not.toMatch(/secret-token|email|private/);
  });

  it('первый известный источник не перезаписывается, прямой заход уступает ему', () => {
    visit('/');
    captureSignupSource(false);
    expect(getSignupSource()).toMatchObject({ landing: '/' });
    visit('/demo', 'https://dzen.ru/a/1');
    captureSignupSource(false);
    visit('/login?utm_source=instagram');
    captureSignupSource(false);
    expect(getSignupSource()).toMatchObject({ referrer: 'dzen.ru', landing: '/demo' });
    expect(getSignupSource()?.source).toBeUndefined();
  });

  it.each(['https://oauth.telegram.org/auth', 'https://id.vk.com/', 'https://auth.robokassa.ru/x', 'https://avtorstudio.com/demo'])(
    'возврат с %s — не источник', (referrer) => {
      visit('/');
      captureSignupSource(false);
      visit('/login', referrer);
      captureSignupSource(false);
      expect(getSignupSource()).toMatchObject({ landing: '/' });
      expect(getSignupSource()?.referrer).toBeUndefined();
    },
  );

  it('до ответа о куки не переживает вкладку, после «Принять» хранится 30 дней', () => {
    vi.useFakeTimers();
    visit('/', 'https://t.me/');
    captureSignupSource(false);
    expect(localStorage).toHaveLength(0);
    applySourceConsent(true);
    sessionStorage.clear();
    vi.advanceTimersByTime(29 * 86_400_000);
    expect(getSignupSource()).toMatchObject({ referrer: 't.me' });
    vi.advanceTimersByTime(2 * 86_400_000);
    expect(getSignupSource()).toBeNull();
  });

  it('после «Отклонить» ничего не остаётся', () => {
    visit('/', 'https://t.me/');
    captureSignupSource(true);
    applySourceConsent(false);
    expect(getSignupSource()).toBeNull();
    expect(sessionStorage.length + localStorage.length).toBe(0);
  });

  it('повреждённая запись не мешает регистрации', () => {
    localStorage.setItem('signup_source', '{oops');
    expect(getSignupSource()).toBeNull();
  });
});
