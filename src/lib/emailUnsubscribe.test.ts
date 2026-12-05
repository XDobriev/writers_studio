import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendEmail } from '../../supabase/functions/_shared/email.ts';
import { handleUnsubscribe, listUnsubscribeHeaders } from '../../supabase/functions/_shared/unsubscribe.ts';

const TOKEN = '28c5610c-7ff5-43dc-b35e-42beb4d40c63';
const URL_ = `https://x.test/functions/v1/email-unsubscribe?token=${TOKEN}`;
afterEach(() => vi.unstubAllGlobals());

describe('List-Unsubscribe', () => {
  it('заголовки одного клика уходят в Resend', async () => {
    vi.stubGlobal('Deno', { env: { get: (k: string) => (k === 'RESEND_API_KEY' ? 'k' : undefined) } });
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await sendEmail({ to: 'a@b.ru', subject: 's', html: 'h', plaintext: 'p', headers: listUnsubscribeHeaders(URL_) });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).headers).toEqual({
      'List-Unsubscribe': `<${URL_}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('POST отключает согласие по токену', async () => {
    const unsubscribe = vi.fn().mockResolvedValue({ error: null });
    const res = await handleUnsubscribe(new Request(URL_, { method: 'POST' }), unsubscribe);
    expect(res.status).toBe(200);
    expect(unsubscribe).toHaveBeenCalledWith(TOKEN);
  });

  it('GET ничего не меняет и ведёт на страницу отписки (сканеры ссылок)', async () => {
    const unsubscribe = vi.fn();
    const res = await handleUnsubscribe(new Request(URL_), unsubscribe);
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe(`https://avtorstudio.com/unsubscribe?token=${TOKEN}`);
    expect(unsubscribe).not.toHaveBeenCalled();
  });

  it('кривой токен — 400, ошибка БД — 500, другие методы — 405', async () => {
    const unsubscribe = vi.fn().mockResolvedValue({ error: { message: 'x' } });
    expect((await handleUnsubscribe(new Request('https://x.test/?token=abc', { method: 'POST' }), unsubscribe)).status).toBe(400);
    expect(unsubscribe).not.toHaveBeenCalled();
    expect((await handleUnsubscribe(new Request(URL_, { method: 'POST' }), unsubscribe)).status).toBe(500);
    expect((await handleUnsubscribe(new Request(URL_, { method: 'PUT' }), unsubscribe)).status).toBe(405);
  });
});
