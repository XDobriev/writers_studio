import { afterEach, describe, expect, it } from 'vitest';
import { isNetworkFailure } from './useOnlineStatus';

function setOnline(online: boolean): void {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: online }, configurable: true, writable: true });
}

describe('isNetworkFailure', () => {
  afterEach(() => setOnline(true));

  it.each([
    ['Chrome', new TypeError('Failed to fetch')],
    ['Firefox', new TypeError('NetworkError when attempting to fetch resource.')],
    ['Safari', new TypeError('Load failed')],
    ['Node', new TypeError('fetch failed')],
    ['DbError из repository', Object.assign(new Error('[notes] TypeError: Failed to fetch'), { code: '' })],
  ])('оборванный fetch при navigator.onLine === true (%s) — сбой сети', (_name, err) => {
    setOnline(true);
    expect(isNetworkFailure(err)).toBe(true);
  });

  it('ответ сервера с кодом — не сбой сети, даже если в тексте есть похожие слова', () => {
    setOnline(true);
    expect(isNetworkFailure(Object.assign(new Error('fetch failed in trigger'), { code: 'P0001' }))).toBe(false);
    expect(isNetworkFailure(Object.assign(new Error('row-level security'), { code: '42501' }))).toBe(false);
    expect(isNetworkFailure(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))).toBe(false);
  });

  it('обычные ошибки и не-объекты — не сбой сети', () => {
    setOnline(true);
    expect(isNetworkFailure(new Error('Сущность не поддерживает update'))).toBe(false);
    expect(isNetworkFailure(null)).toBe(false);
    expect(isNetworkFailure('Failed to fetch')).toBe(false);
  });

  it('браузер без сети — любая ошибка считается сбоем сети', () => {
    setOnline(false);
    expect(isNetworkFailure(new Error('что угодно'))).toBe(true);
  });
});
