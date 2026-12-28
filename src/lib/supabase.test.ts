import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Firefox без сети отвечает на повторный запрос из своего HTTP-кэша: старый список глав
// выглядел свежим ответом сервера, и только что созданная глава пропадала из меню.
describe('запросы к серверу не берутся из HTTP-кэша браузера', () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('[]', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }));

  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockClear();
    vi.stubEnv('VITE_SUPABASE_URL', 'http://supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('чтение таблицы и RPC уходят с cache: no-store, остальное в запросе не меняется', async () => {
    const { supabase } = await import('./supabase');
    const abort = new AbortController();

    await supabase.from('chapters').select('id').eq('book_id', 'b1').abortSignal(abort.signal);
    await supabase.rpc('book_owner_is_paid', { p_book: 'b1' });

    const [list, rpc] = fetchMock.mock.calls;
    expect(String(list[0])).toContain('/rest/v1/chapters?select=id&book_id=eq.b1');
    expect(list[1]).toMatchObject({ method: 'GET', cache: 'no-store', signal: abort.signal });
    expect(new Headers(list[1]?.headers).get('apikey')).toBe('anon');
    expect(rpc[1]).toMatchObject({ method: 'POST', cache: 'no-store' });
  });
});
