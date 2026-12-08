// Недельный отчёт (#21 в docs/email-map.md): воскресенье 18:00 МСК, тем, кто дал согласие и писал на неделе.
// Запуск: pg_cron (20261206231000), Bearer = CRON_SECRET. Деплой: --no-verify-jwt.
// Проверка доставки: тело {"test_user_id": "<uuid>", "dry_run": true|false} — одно письмо на адрес этого
// пользователя с его статистикой, без условий выборки и без отметки weekly_report_sent_at.
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { clip, timingSafeEqual } from '../_shared/crypto.ts';
import { bearer, json } from '../_shared/http.ts';
import { isDeliverableEmail, sendEmail } from '../_shared/email.ts';
import { parseRetentionRequest } from '../_shared/retentionRequest.ts';
import { listUnsubscribeHeaders } from '../_shared/unsubscribe.ts';
import { deliverTest, testRecipient } from '../_shared/testSend.ts';
import { weeklyReportEmail } from '../_shared/weeklyReportEmail.ts';

type Recipient = {
  user_id: string;
  email: string;
  display_name: string | null;
  unsubscribe_token: string;
  words_week: number;
  active_days: number;
  streak: number;
  book_title: string | null;
  daily_goal: number | null;
  goal_days: number;
};

function mail(r: Recipient, supabaseUrl: string) {
  return {
    to: r.email,
    headers: listUnsubscribeHeaders(`${supabaseUrl}/functions/v1/email-unsubscribe?token=${r.unsubscribe_token}`),
    ...weeklyReportEmail({
      name: clip(r.display_name || 'Автор', 60),
      wordsWeek: r.words_week,
      activeDays: r.active_days,
      streak: r.streak,
      bookTitle: r.book_title ? clip(r.book_title, 80) : null,
      dailyGoal: r.daily_goal,
      goalDays: r.goal_days,
    }, `https://avtorstudio.com/unsubscribe?token=${r.unsubscribe_token}`),
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret  = Deno.env.get('CRON_SECRET');
  if (!supabaseUrl || !serviceKey || !cronSecret || !Deno.env.get('RESEND_API_KEY')) {
    console.error('[weekly-report] missing env');
    return json(500, { error: 'server misconfigured' });
  }
  const token = bearer(req);
  if (!token || !timingSafeEqual(token, cronSecret)) return json(401, { error: 'unauthorized' });

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const request = parseRetentionRequest(await req.text());
  if (request.mode === 'invalid') return json(400, { error: 'bad request' });
  if (request.mode === 'test') return await sendTest(db, supabaseUrl, request.userId, request.dryRun);

  const { data, error } = await db.rpc('get_weekly_report_recipients');
  if (error) {
    console.error('[weekly-report] rpc error', error.message);
    return json(500, { error: 'db error' });
  }

  let sent = 0;
  let failed = 0;
  for (const r of (data ?? []) as Recipient[]) {
    if (!isDeliverableEmail(r.email) || !r.unsubscribe_token) continue;
    const res = await sendEmail(mail(r, supabaseUrl));
    if (res.ok) {
      const { error: markErr } = await db.from('profiles')
        .update({ weekly_report_sent_at: new Date().toISOString() }).eq('user_id', r.user_id);
      if (markErr) console.error('[weekly-report] mark sent failed:', markErr.message);
      sent++;
    } else {
      console.error('[weekly-report] send failed:', res.error);
      failed++;
    }
  }
  console.log(`[weekly-report] done: sent=${sent} failed=${failed}`);
  return json(200, { sent, failed_count: failed });
});

async function sendTest(db: SupabaseClient, supabaseUrl: string, userId: string, dryRun: boolean) {
  const to = await testRecipient(db, userId);
  if (to instanceof Response) return to;

  // Статистика недели из той же выборки, если пользователь в неё попадает; иначе — образец с нулями.
  const { data: rows } = await db.rpc('get_weekly_report_recipients');
  const own = ((rows ?? []) as Recipient[]).find((r) => r.user_id === userId);
  const r: Recipient = own ?? {
    user_id: userId, email: to.email, unsubscribe_token: to.unsubscribeToken, display_name: to.name,
    words_week: 0, active_days: 0, streak: 0, book_title: null, daily_goal: null, goal_days: 0,
  };
  const m = mail({ ...r, email: to.email, unsubscribe_token: to.unsubscribeToken }, supabaseUrl);
  const selection = { in_selection: Boolean(own) };
  return deliverTest('weekly-report', m, dryRun, { preview: selection, delivered: selection });
}
