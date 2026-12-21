import { afterEach, describe, expect, it } from 'vitest';
import { isNetworkFailure, isRequestAborted } from './useOnlineStatus';
import { DbError } from './repository';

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

describe('isRequestAborted', () => {
  it.each([
    ['нативный AbortError', Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })],
    ['PostgREST AbortError с пустым code', { message: 'AbortError: The user aborted a request.', details: '', hint: '', code: '' }],
    ['PostgREST signal is aborted', { message: 'AbortError: signal is aborted without reason', code: '' }],
    ['DbError обёртка AbortError', new DbError('AbortError: The user aborted a request.', '', 'chapters')],
    ['DbError с undefined code', new DbError('AbortError: signal is aborted', undefined, 'notes')],
  ])('распознаёт прерванный запрос: %s', (_name, err) => {
    expect(isRequestAborted(err)).toBe(true);
  });

  it('не считает прерванным ответ сервера с непустым code и прикладные ошибки', () => {
    expect(isRequestAborted({ message: 'AbortError in trigger', code: 'P0001' })).toBe(false);
    expect(isRequestAborted(new DbError('new row violates row-level security policy', '42501', 'chapters'))).toBe(false);
    expect(isRequestAborted(new Error('Главу меняют прямо сейчас. Повторите удаление чуть позже.'))).toBe(false);
    expect(isRequestAborted(new Error('Нет прав'))).toBe(false);
    expect(isRequestAborted(null)).toBe(false);
    expect(isRequestAborted('AbortError')).toBe(false);
  });
});
