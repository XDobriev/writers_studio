// Retention-письмо неактивным 7+ дней (раз в неделю на пользователя).
// Запуск: pg_cron 07:00 UTC (20261022000900), резерв — ручной workflow. Bearer = CRON_SECRET.
// Деплой: --no-verify-jwt.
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
