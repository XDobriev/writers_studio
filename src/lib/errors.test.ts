import { describe, it, expect, vi } from 'vitest';

vi.mock('./monitoring', () => ({ captureMessage: vi.fn() }));
vi.mock('./auth', () => ({
  translateAuthError: (m: string) => (m === 'Invalid login credentials' ? 'Неверная почта или пароль.' : m),
}));

import { toUserMessage } from './errors';
import { captureMessage } from './monitoring';

describe('toUserMessage', () => {
  it('сырые ошибки Postgres/PostgREST не попадают в интерфейс', () => {
    expect(toUserMessage('[books] new row violates row-level security policy for table "books"'))
      .toMatch(/Нет доступа/);
    expect(toUserMessage({ message: 'duplicate key value', code: '23505' })).toBe('Такая запись уже существует.');
  });

  it('сеть', () => {
    expect(toUserMessage(new TypeError('Failed to fetch'))).toMatch(/Нет соединения/);
  });

  it('лимит тарифа', () => {
    expect(toUserMessage({ message: 'plan_limit', code: 'P0001' })).toMatch(/лимит бесплатного тарифа/);
  });

  it('ошибки авторизации переводятся словарём', () => {
    expect(toUserMessage('Invalid login credentials')).toBe('Неверная почта или пароль.');
  });

  it('русское сообщение без технического префикса — как есть', () => {
    expect(toUserMessage('Не удалось сохранить цель')).toBe('Не удалось сохранить цель');
  });

  it('одна ошибка уходит в мониторинг один раз, даже если экран перерисовывается', () => {
    vi.mocked(captureMessage).mockClear();
    const error = new Error('internal error');
    toUserMessage(error);
    toUserMessage(error);
    expect(captureMessage).toHaveBeenCalledTimes(1);
    toUserMessage(new Error('internal error'));
    expect(captureMessage).toHaveBeenCalledTimes(2);
  });

  it('неизвестное английское — общий текст', () => {
    expect(toUserMessage(new Error('Edge Function returned a non-2xx status code'))).toMatch(/^Не удалось/);
  });
});
