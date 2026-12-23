// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const rpc = vi.fn();
vi.mock('./supabase', () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));
vi.mock('./auth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

import { useBookEntitlements } from './useBookEntitlements';
import { QUERY_KEYS } from './queries';

type Result = ReturnType<typeof useBookEntitlements>;

let root: Root | null = null;
let client: QueryClient;

async function read(bookId: string | undefined): Promise<Result> {
  let result: Result | undefined;
  function Probe() {
    result = useBookEntitlements(bookId);
    return null;
  }
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client }, createElement(Probe)));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return result!;
}

function seed(ownerId: string, myPlan: 'free' | 'lifetime') {
  client.setQueryData(QUERY_KEYS.book('b1'), { id: 'b1', user_id: ownerId });
  client.setQueryData(QUERY_KEYS.profile('me'), { user_id: 'me', plan: myPlan, plan_expires_at: null });
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rpc.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  client.clear();
});

describe('useBookEntitlements', () => {
  it('своя книга: свой тариф, тариф владельца не запрашивается', async () => {
    seed('me', 'free');
    const r = await read('b1');
    expect(r).toMatchObject({ isPro: false, ownerPlan: null });
    expect(r.limits.maxCharacters).toBe(3);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('чужая платная книга: бесплатному соавтору лимиты не мешают', async () => {
    seed('owner', 'free');
    rpc.mockResolvedValue({ data: true, error: null });
    const r = await read('b1');
    expect(rpc).toHaveBeenCalledWith('book_owner_is_paid', { p_book: 'b1' });
    expect(r).toMatchObject({ isPro: true, ownerPlan: 'paid' });
    expect(r.limits.maxCharacters).toBe(Infinity);
    expect(r.limits.maxTimelineEvents).toBe(Infinity);
  });

  it('чужая бесплатная книга: платный соавтор живёт по лимитам владельца', async () => {
    seed('owner', 'lifetime');
    rpc.mockResolvedValue({ data: false, error: null });
    const r = await read('b1');
    expect(r).toMatchObject({ isPro: false, ownerPlan: 'free' });
    expect(r.limits.maxCharacters).toBe(3);
    expect(r.limits.maxTimelineEvents).toBe(10);
  });

  it('тариф владельца узнать не удалось: остаётся свой', async () => {
    seed('owner', 'lifetime');
    rpc.mockResolvedValue({ data: null, error: { message: 'нет сети' } });
    const r = await read('b1');
    expect(r).toMatchObject({ isPro: true, ownerPlan: 'unknown' });
  });

  it('ответа ещё нет: тариф владельца неизвестен, а не бесплатный', async () => {
    seed('owner', 'free');
    rpc.mockReturnValue(new Promise(() => {}));
    const r = await read('b1');
    expect(r).toMatchObject({ isPro: false, ownerPlan: 'unknown' });
  });

  it('профиль ещё грузится: кнопки «создать» не уводят в покупку Pro, экспорт закрыт', async () => {
    client.setQueryData(QUERY_KEYS.book('b1'), { id: 'b1', user_id: 'me' });
    // Запрос профиля не отвечает.
    client.setQueryDefaults(QUERY_KEYS.profile('me'), { queryFn: () => new Promise(() => {}) });
    client.prefetchQuery({ queryKey: QUERY_KEYS.profile('me') });
    const r = await read('b1');
    expect(r.limits.maxCharacters).toBe(Infinity);
    expect(r.limits.maxTimelineEvents).toBe(Infinity);
    expect(r.limits.maxBooks).toBe(Infinity);
    expect(r).toMatchObject({ isPro: false, limits: { canExportRich: false } });
  });

  it('хозяин книги известен только после её загрузки', async () => {
    seed('me', 'free');
    expect((await read('b1')).isOwner).toBe(true);
    act(() => root!.unmount());
    seed('owner', 'free');
    rpc.mockResolvedValue({ data: true, error: null });
    expect((await read('b1')).isOwner).toBe(false);
    act(() => root!.unmount());
    // Пока книга грузится, своей её считать нельзя.
    client.clear();
    client.setQueryDefaults(QUERY_KEYS.book('b1'), { queryFn: () => new Promise(() => {}) });
    expect((await read('b1')).isOwner).toBe(false);
  });

  it('без книги (демо): свой тариф', async () => {
    client.setQueryData(QUERY_KEYS.profile('me'), { user_id: 'me', plan: 'lifetime', plan_expires_at: null });
    const r = await read(undefined);
    expect(r).toMatchObject({ isPro: true, ownerPlan: null });
    expect(rpc).not.toHaveBeenCalled();
  });
});
