// Отписка из почтового клиента (RFC 8058). Чистый модуль: доступ к БД передаётся снаружи.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function listUnsubscribeHeaders(oneClickUrl: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${oneClickUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

/**
 * POST — отписка в один клик. GET только перенаправляет на страницу с кнопкой:
 * почтовые сканеры открывают ссылки сами.
 */
export async function handleUnsubscribe(
  req: Request,
  unsubscribe: (token: string) => Promise<{ error: { message: string } | null }>,
): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const token = new URL(req.url).searchParams.get('token') ?? '';
  if (!UUID_RE.test(token)) return new Response('bad token', { status: 400 });
  if (req.method === 'GET') {
    return new Response(null, { status: 302, headers: { Location: `https://avtorstudio.com/unsubscribe?token=${token}` } });
  }
  const { error } = await unsubscribe(token);
  if (error) {
    console.error('[email-unsubscribe] rpc error', error.message);
    return new Response('error', { status: 500 });
  }
  return new Response('ok', { status: 200 });
}
