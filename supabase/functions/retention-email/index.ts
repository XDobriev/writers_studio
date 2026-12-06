// Retention-письмо неактивным 7+ дней (раз в неделю на пользователя).
// Запуск: pg_cron 07:00 UTC (20261022000900), резерв — ручной workflow. Bearer = CRON_SECRET.
// Деплой: --no-verify-jwt.
// Проверка доставки: тело {"test_user_id": "<uuid>", "dry_run": true|false} — одно письмо на адрес этого
// пользователя, без выборки и без отметки retention_email_sent_at (см. _shared/retentionRequest.ts).
//
// display_name и название книги — пользовательский ввод (подтверждения email нет):
// обрезаются здесь и экранируются в retentionEmail, иначе письмо от studio@avtorstudio.com можно было
// превратить в фишинг. Адреса *.local (Telegram/VK) не получают писем — их отсекает и
// get_inactive_users_for_retention (20261022000300), и проверка здесь.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { clip, timingSafeEqual } from '../_shared/crypto.ts';
import { bearer, json } from '../_shared/http.ts';
import { isDeliverableEmail, sendEmail } from '../_shared/email.ts';
import { retentionEmail } from '../_shared/retentionEmail.ts';
import { parseRetentionRequest } from '../_shared/retentionRequest.ts';
import { listUnsubscribeHeaders } from '../_shared/unsubscribe.ts';

type InactiveUser = {
  user_id: string;
  email: string;
  display_name: string | null;
  book_title: string | null;
  unsubscribe_token?: string;
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret  = Deno.env.get('CRON_SECRET');
  if (!supabaseUrl || !serviceKey || !cronSecret || !Deno.env.get('RESEND_API_KEY')) {
    console.error('[retention-email] missing env');
    return json(500, { error: 'server misconfigured' });
  }

  const token = bearer(req);
  if (!token || !timingSafeEqual(token, cronSecret)) return json(401, { error: 'unauthorized' });

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  const request = parseRetentionRequest(await req.text());
  if (request.mode === 'invalid') return json(400, { error: 'bad request' });
  if (request.mode === 'test') return await sendTest(db, supabaseUrl, request.userId, request.dryRun);

  const { data: users, error: fetchErr } = await db.rpc('get_inactive_users_for_retention');
  if (fetchErr) {
    console.error('[retention-email] rpc error', fetchErr.message);
    return json(500, { error: 'db error' });
  }

  let sent = 0;
  let failed = 0;
  for (const user of (users ?? []) as InactiveUser[]) {
    // Без токена нет ссылки отписки (не применена 20261204093556) — не шлём.
    if (!isDeliverableEmail(user.email) || !user.unsubscribe_token) continue;
    const name  = clip(user.display_name || 'Автор', 60);
    const title = clip(user.book_title || 'ваша книга', 80);

    const res = await sendEmail({
      to: user.email,
      headers: listUnsubscribeHeaders(`${supabaseUrl}/functions/v1/email-unsubscribe?token=${user.unsubscribe_token}`),
      ...retentionEmail(name, title, `https://avtorstudio.com/unsubscribe?token=${user.unsubscribe_token}`),
    });
    if (res.ok) {
      const { error } = await db
        .from('profiles')
        .update({ retention_email_sent_at: new Date().toISOString() })
        .eq('user_id', user.user_id);
      if (error) console.error('[retention-email] mark sent failed:', error.message);
      sent++;
    } else {
      console.error('[retention-email] send failed:', res.error);
      failed++;
    }
  }

  console.log(`[retention-email] done: sent=${sent} failed=${failed}`);
  return json(200, { sent, failed_count: failed });
});

async function sendTest(db: ReturnType<typeof createClient>, supabaseUrl: string, userId: string, dryRun: boolean) {
  const { data: auth, error: authErr } = await db.auth.admin.getUserById(userId);
  const user = auth?.user;
  if (authErr || !user?.email || !isDeliverableEmail(user.email)) return json(404, { error: 'user not found or email not deliverable' });

  const { data: profile } = await db.from('profiles').select('unsubscribe_token').eq('user_id', userId).maybeSingle();
  const unsubscribeToken = (profile as { unsubscribe_token?: string } | null)?.unsubscribe_token;
  if (!unsubscribeToken) return json(409, { error: 'no unsubscribe token' });

  const { data: book } = await db
    .from('books').select('title').eq('user_id', userId).order('updated_at', { ascending: false }).limit(1).maybeSingle();
  const meta = user.user_metadata ?? {};
  const name = clip(String(meta.full_name ?? meta.name ?? user.email.split('@')[0]), 60);
  const title = clip((book as { title?: string } | null)?.title || 'ваша книга', 80);

  const mail = retentionEmail(name, title, `https://avtorstudio.com/unsubscribe?token=${unsubscribeToken}`);
  if (dryRun) return json(200, { test: true, dry_run: true, subject: mail.subject, book_title: title });

  const res = await sendEmail({
    to: user.email,
    headers: listUnsubscribeHeaders(`${supabaseUrl}/functions/v1/email-unsubscribe?token=${unsubscribeToken}`),
    ...mail,
  });
  if (!res.ok) {
    console.error('[retention-email] test send failed:', res.error);
    return json(502, { error: 'send failed' });
  }
  return json(200, { test: true, sent: true, subject: mail.subject });
}
