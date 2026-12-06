// Личное письмо основателя «Что мешает писать?» (#22 в docs/email-map.md). Только вручную:
// первые 50 зарегистрированных, согласие на письма, 14+ дней без входа, каждому один раз
// (get_founder_letter_candidates, 20261206231000). Bearer = CRON_SECRET. Деплой: --no-verify-jwt.
// Тело запроса — _shared/founderLetterRequest.ts (без явного {"send": true} ничего не отправляет).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { clip, timingSafeEqual } from '../_shared/crypto.ts';
import { bearer, json } from '../_shared/http.ts';
import { isDeliverableEmail, sendEmail } from '../_shared/email.ts';
import { founderLetterEmail, FOUNDER_FROM, SUPPORT_REPLY_TO } from '../_shared/founderLetterEmail.ts';
import { parseFounderLetterRequest } from '../_shared/founderLetterRequest.ts';
import { listUnsubscribeHeaders } from '../_shared/unsubscribe.ts';

type Candidate = { user_id: string; email: string; display_name: string | null; unsubscribe_token: string };

function mail(c: Candidate, supabaseUrl: string) {
  return {
    to: c.email,
    from: FOUNDER_FROM,
    replyTo: SUPPORT_REPLY_TO,
    headers: listUnsubscribeHeaders(`${supabaseUrl}/functions/v1/email-unsubscribe?token=${c.unsubscribe_token}`),
    ...founderLetterEmail(clip(c.display_name || 'Здравствуйте', 60), `https://avtorstudio.com/unsubscribe?token=${c.unsubscribe_token}`),
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret  = Deno.env.get('CRON_SECRET');
  if (!supabaseUrl || !serviceKey || !cronSecret || !Deno.env.get('RESEND_API_KEY')) {
    console.error('[founder-letter] missing env');
    return json(500, { error: 'server misconfigured' });
  }
  const token = bearer(req);
  if (!token || !timingSafeEqual(token, cronSecret)) return json(401, { error: 'unauthorized' });

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const request = parseFounderLetterRequest(await req.text());
  if (request.mode === 'invalid') return json(400, { error: 'bad request: {"dry_run":true}, {"send":true} or {"test_user_id":"…"}' });

  if (request.mode === 'test') {
    const { data: auth, error: authErr } = await db.auth.admin.getUserById(request.userId);
    const user = auth?.user;
    if (authErr || !user?.email || !isDeliverableEmail(user.email)) return json(404, { error: 'user not found or email not deliverable' });
    const { data: profile } = await db.from('profiles').select('unsubscribe_token').eq('user_id', request.userId).maybeSingle();
    const unsubscribeToken = (profile as { unsubscribe_token?: string } | null)?.unsubscribe_token;
    if (!unsubscribeToken) return json(409, { error: 'no unsubscribe token' });
    const meta = user.user_metadata ?? {};
    const m = mail({
      user_id: request.userId, email: user.email, unsubscribe_token: unsubscribeToken,
      display_name: String(meta.full_name ?? meta.name ?? user.email.split('@')[0]),
    }, supabaseUrl);
    if (request.dryRun) return json(200, { test: true, dry_run: true, subject: m.subject });
    const res = await sendEmail(m);
    if (!res.ok) {
      console.error('[founder-letter] test send failed:', res.error);
      return json(502, { error: 'send failed' });
    }
    return json(200, { test: true, sent: true, subject: m.subject });
  }

  const { data, error } = await db.rpc('get_founder_letter_candidates');
  if (error) {
    console.error('[founder-letter] rpc error', error.message);
    return json(500, { error: 'db error' });
  }
  const candidates = ((data ?? []) as Candidate[]).filter((c) => isDeliverableEmail(c.email) && c.unsubscribe_token);
  if (request.mode === 'preview') {
    return json(200, { dry_run: true, count: candidates.length, user_ids: candidates.map((c) => c.user_id) });
  }

  let sent = 0;
  let failed = 0;
  for (const c of candidates) {
    const res = await sendEmail(mail(c, supabaseUrl));
    if (res.ok) {
      const { error: markErr } = await db.from('profiles')
        .update({ founder_letter_sent_at: new Date().toISOString() }).eq('user_id', c.user_id);
      if (markErr) console.error('[founder-letter] mark sent failed:', markErr.message);
      sent++;
    } else {
      console.error('[founder-letter] send failed:', res.error);
      failed++;
    }
  }
  console.log(`[founder-letter] done: sent=${sent} failed=${failed}`);
  return json(200, { sent, failed_count: failed });
});
