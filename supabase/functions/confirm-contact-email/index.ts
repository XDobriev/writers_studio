// Почта для писем о книге у вошедших через Telegram и VK. Вызывает сам автор, verify_jwt: true.
// POST { email } → { ok: true }: письмо со ссылкой ушло, согласие записано. Адрес начнёт действовать только после
// нажатия кнопки на /confirm-email. Токен создаёт request_contact_email (только service_role) и клиенту не
// отдаётся: иначе можно подтвердить чужой адрес. Лимиты (5 в сутки с аккаунта, 2 на ящик) — внутри RPC.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { bearer, corsHeaders, json } from '../_shared/http.ts';
import { parseAddress, sendEmail } from '../_shared/email.ts';
import { confirmLink, contactEmailLetter } from '../_shared/contactEmailLetter.ts';

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' }, cors);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    console.error('[confirm-contact-email] missing env');
    return json(500, { error: 'server misconfigured' }, cors);
  }

  const token = bearer(req);
  if (!token) return json(401, { error: 'missing auth' }, cors);
  const body = await req.json().catch(() => null) as { email?: unknown } | null;
  const email = parseAddress(body?.email);
  if (!email) return json(400, { error: 'invalid_email' }, cors);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: { user }, error: userError } = await admin.auth.getUser(token);
  if (userError || !user) return json(401, { error: 'invalid token' }, cors);

  // Прежний ожидающий адрес: request_contact_email его заменит, а письмо может не уйти.
  const { data: before, error: beforeError } = await admin.from('profiles').select('contact_email_pending').eq('user_id', user.id).maybeSingle();
  if (beforeError) {
    console.error('[confirm-contact-email] profile read failed:', beforeError.code, beforeError.message);
    return json(500, { error: 'db error' }, cors);
  }

  const { data: confirmToken, error: rpcError } = await admin.rpc('request_contact_email', { p_user: user.id, p_email: email });
  if (rpcError || typeof confirmToken !== 'string') {
    const msg = rpcError?.message ?? '';
    if (msg.includes('rate_limit') || msg.includes('recipient_limit')) return json(429, { error: 'rate_limit' }, cors);
    if (msg.includes('invalid email')) return json(400, { error: 'invalid_email' }, cors);
    if (msg.includes('not_needed')) return json(409, { error: 'not_needed' }, cors);
    console.error('[confirm-contact-email] rpc failed:', rpcError?.code, rpcError?.message);
    return json(500, { error: 'db error' }, cors);
  }

  const sent = await sendEmail({ to: email, ...contactEmailLetter(confirmLink(confirmToken)) });
  if (!sent.ok) {
    console.error('[confirm-contact-email] send failed:', sent.error);
    // Иначе настройки ждали бы письма, которого не было, а ссылка на прежний адрес перестала бы действовать.
    const { error: restoreError } = await admin.from('profiles')
      .update({ contact_email_pending: before?.contact_email_pending ?? null })
      .eq('user_id', user.id).eq('contact_email_pending', email);
    if (restoreError) console.error('[confirm-contact-email] restore failed:', restoreError.code, restoreError.message);
    return json(502, { error: 'send_failed' }, cors);
  }

  // Согласие — после отправки: иначе при сбое почты вопрос пропал бы, а адреса нет.
  const db = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { error: consentError } = await db.rpc('answer_letters', { p_consent: true });
  if (consentError) {
    console.error('[confirm-contact-email] consent failed:', consentError.code, consentError.message);
    return json(500, { error: 'db error' }, cors);
  }
  return json(200, { ok: true }, cors);
});
