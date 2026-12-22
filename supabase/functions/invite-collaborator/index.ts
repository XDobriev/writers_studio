// supabase/functions/invite-collaborator/index.ts
//
// Приглашение соавтора в книгу (F-1). Вызывает владелец книги из браузера, verify_jwt: true.
// POST { book_id, role: 'editor'|'viewer', email? }
//   → { link, emailed }  — ссылка /invite/<токен> возвращается всегда (её можно передать самому);
//                          письмо уходит, только если указан email.
//
// Приглашение создаёт RPC create_book_invitation от имени вызывающего (RLS и проверка
// «только владелец», лимиты 3 соавторов на книгу, 20 приглашений в сутки с аккаунта и 2 в сутки
// на один адрес — внутри RPC).
// Токен в БД не хранится (только sha256), письмо — единственное место, где он уходит наружу.
// Сбой отправки письма приглашение не отменяет: владелец получает ссылку и emailed: false.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { bearer, corsHeaders, json } from '../_shared/http.ts';
import { sendEmail } from '../_shared/email.ts';
import { inviteEmail, inviteLink, inviteRpcArgs, parseInviteRequest } from '../_shared/collaboratorInvite.ts';

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' }, cors);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    console.error('[invite-collaborator] missing env');
    return json(500, { error: 'server misconfigured' }, cors);
  }

  const token = bearer(req);
  if (!token) return json(401, { error: 'missing auth' }, cors);

  const parsed = parseInviteRequest(await req.text());
  if (!parsed.ok) return json(400, { error: 'invalid request' }, cors);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: { user }, error: userError } = await admin.auth.getUser(token);
  if (userError || !user) return json(401, { error: 'invalid token' }, cors);

  // От имени пользователя: RPC и RLS видят его auth.uid().
  const db = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: inviteToken, error: rpcError } = await db.rpc('create_book_invitation', inviteRpcArgs(parsed));
  if (rpcError || typeof inviteToken !== 'string') {
    const msg = rpcError?.message ?? '';
    if (msg.includes('rate_limit')) return json(429, { error: 'rate_limit' }, cors);
    if (msg.includes('recipient_limit')) return json(429, { error: 'recipient_limit' }, cors);
    if (msg.includes('collaborator_limit')) return json(409, { error: 'collaborator_limit' }, cors);
    if (rpcError?.code === '42501') return json(403, { error: 'forbidden' }, cors);
    console.error('[invite-collaborator] rpc failed:', rpcError?.code, rpcError?.message);
    return json(500, { error: 'db error' }, cors);
  }

  const link = inviteLink(inviteToken);
  let emailed = false;

  if (parsed.email) {
    const [{ data: book }, { data: profile }] = await Promise.all([
      db.from('books').select('title').eq('id', parsed.bookId).maybeSingle(),
      admin.from('profiles').select('display_name').eq('user_id', user.id).maybeSingle(),
    ]);
    const mail = inviteEmail({
      inviterName: profile?.display_name ?? '',
      bookTitle: book?.title ?? '',
      role: parsed.role,
      link,
    });
    const sent = await sendEmail({ to: parsed.email, ...mail });
    emailed = sent.ok;
    if (!sent.ok) console.error('[invite-collaborator] send failed:', sent.error);
  }

  return json(200, { link, emailed }, cors);
});
