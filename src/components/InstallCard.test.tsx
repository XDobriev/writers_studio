// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const UA = {
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  iphoneTelegram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
};

let root: Root | null = null;
let host: HTMLDivElement;

function device(userAgent: string, extra: { maxTouchPoints?: number; standalone?: boolean } = {}) {
  const values = { userAgent, maxTouchPoints: 0, standalone: undefined, ...extra };
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(navigator, name, { value, configurable: true });
  }
}

/** Загрузка страницы заново: у модуля чистое состояние, localStorage остаётся. */
async function open() {
  if (root) { act(() => root!.unmount()); host.remove(); }
  vi.resetModules();
  const { listenForInstallPrompt } = await import('../lib/installPrompt');
  const { InstallCard } = await import('./InstallCard');
  listenForInstallPrompt();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(InstallCard)));
}

function offerInstall(prompt = vi.fn(async () => ({ outcome: 'accepted' }))) {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
  act(() => { window.dispatchEvent(event); });
  return { event, prompt };
}

const click = async (label: string) => act(async () => {
  [...host.querySelectorAll('button')].find((b) => (b.textContent || b.getAttribute('aria-label'))!.includes(label))!.click();
});

beforeEach(() => { localStorage.clear(); device(UA.desktop); });
afterEach(() => { act(() => root?.unmount()); root = null; host.remove(); vi.restoreAllMocks(); });

describe('установка кнопкой', () => {
  it('карточки нет, пока браузер не разрешил установку', async () => {
    await open();
    expect(host.textContent).toBe('');
  });

  it('«Установить» открывает окно браузера один раз и убирает карточку', async () => {
    await open();
    const { event, prompt } = offerInstall();
    expect(event.defaultPrevented).toBe(true);
    expect(host.textContent).toContain('отдельным окном');
    await click('Установить');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe('');
  });

  it('отказ в окне браузера не прячет карточку насовсем', async () => {
    await open();
    offerInstall(vi.fn(async () => ({ outcome: 'dismissed' })));
    await click('Установить');
    await open();
    offerInstall();
    expect(host.textContent).toContain('Установить');
  });

  it('сбой окна браузера не оставляет необработанной ошибки', async () => {
    await open();
    offerInstall(vi.fn(async () => { throw new DOMException('used', 'InvalidStateError'); }));
    await click('Установить');
    expect(host.textContent).toBe('');
  });

  it('на Android говорит про домашний экран', async () => {
    device(UA.android);
    await open();
    offerInstall();
    expect(host.textContent).toContain('на домашний экран');
  });
});

describe('крестик и установка запоминаются', () => {
  it('после крестика карточки нет и при следующем открытии', async () => {
    await open();
    offerInstall();
    await click('Скрыть');
    expect(host.textContent).toBe('');
    await open();
    offerInstall();
    expect(host.textContent).toBe('');
  });

  it('установили из меню браузера: карточка уходит', async () => {
    await open();
    offerInstall();
    act(() => { window.dispatchEvent(new Event('appinstalled')); });
    expect(host.textContent).toBe('');
  });

  it('крестик действует, даже если localStorage не пишет', async () => {
    await open();
    offerInstall();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceeded'); });
    await click('Скрыть');
    expect(host.textContent).toBe('');
  });
});

describe('iPhone и iPad', () => {
  it('вместо кнопки показывает два шага', async () => {
    device(UA.iphone, { maxTouchPoints: 5, standalone: false });
    await open();
    expect(host.textContent).toContain('Поделиться');
    expect(host.textContent).toContain('На экран „Домой“');
    expect(host.textContent).not.toContain('Установить');
  });

  it('iPad, который представляется компьютером Mac, тоже получает шаги', async () => {
    device(UA.mac, { maxTouchPoints: 5, standalone: false });
    await open();
    expect(host.textContent).toContain('Поделиться');
  });

  it.each([
    ['уже открыто как приложение', UA.iphone, { maxTouchPoints: 5, standalone: true }],
    ['встроенный браузер Telegram', UA.iphoneTelegram, { maxTouchPoints: 5, standalone: false }],
    ['Safari на Mac', UA.mac, {}],
  ])('карточки нет: %s', async (_name, ua, extra) => {
    device(ua, extra);
    await open();
    expect(host.textContent).toBe('');
  });
});
