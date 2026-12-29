import { describe, it, expect, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

vi.mock('./monitoring', () => ({ captureMessage: vi.fn() }));
vi.mock('./auth', () => ({
  translateAuthError: (m: string) => (m === 'Invalid login credentials' ? 'Неверная почта или пароль.' : m),
}));

import { failedToLoad, toUserMessage } from './errors';
import { captureMessage } from './monitoring';

it('failedToLoad: сбой виден и во время повтора, гаснет только с данными', async () => {
  let answer!: (rows: string[]) => void;
  const queryFn = vi.fn().mockRejectedValueOnce(new Error('500')).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new QueryObserver<string[]>(client, { queryKey: ['x'], queryFn });
  const stop = observer.subscribe(() => {});
  expect(failedToLoad(observer.getCurrentResult())).toBe(false);
  await vi.waitFor(() => expect(failedToLoad(observer.getCurrentResult())).toBe(true));
  const again = observer.refetch();
  await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(true));
  expect(failedToLoad(observer.getCurrentResult())).toBe(true);
  answer([]);
  await again;
  expect(failedToLoad(observer.getCurrentResult())).toBe(false);
  stop();
});

describe('toUserMessage', () => {
  it('сырые ошибки Postgres/PostgREST не попадают в интерфейс', () => {
    expect(toUserMessage('[books] new row violates row-level security policy for table "books"'))
      .toMatch(/Нет доступа/);
    expect(toUserMessage({ message: 'duplicate key value', code: '23505' })).toBe('Такая запись уже существует.');
  });

  it('сеть', () => {
    expect(toUserMessage(new TypeError('Failed to fetch'))).toMatch(/Нет соединения/);
  });

  it('база не успела ответить: не отправляем проверять интернет и сообщаем в мониторинг', () => {
    vi.mocked(captureMessage).mockClear();
    const timeout = Object.assign(new Error('[notes] canceling statement due to statement timeout'), { code: '57014' });
    expect(toUserMessage(timeout)).toBe('Сервер не успел ответить. Попробуйте ещё раз через минуту.');
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(toUserMessage({ message: 'upstream request timeout' })).toMatch(/не успел ответить/);
    expect(toUserMessage({ message: 'Timed out acquiring connection from connection pool.', code: 'PGRST003' })).toMatch(/не успел ответить/);
  });

  it('запрос оборвался по времени в браузере — это сеть', () => {
    expect(toUserMessage(new Error('network timeout'))).toMatch(/Нет соединения/);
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
