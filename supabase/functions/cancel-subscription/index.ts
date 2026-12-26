// supabase/functions/cancel-subscription/index.ts
//
// Отмена, возобновление и пауза Pro-подписки пользователем. Bearer пользователя, verify_jwt: true.
// POST                → cancel_at_period_end = true  (отмена). Body: { reason, comment? }
// POST ?resume=true   → cancel_at_period_end = false (возобновление)
// PUT                 → пауза: { months: 1|2|3, reason?, comment? }; { months: 0 } — вернуться раньше.
// Пауза идёт через PUT нарочно: прежняя версия функции отвечает на него 405, а POST отменил бы подписку.
// Правила паузы — RPC set_subscription_pause (20261226140000_subscription_pause.sql).
//
// Причина отмены пишется здесь (service role) только после успешной отмены — клиентский
// INSERT в cancellation_reasons отозван (20261022000100). Сбой записи причины отмену не откатывает.
// Доступ сохраняется до plan_expires_at; billing-scheduler понижает отменённую сразу по истечении.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { SYSTEM_ADMIN_ID, bearer, corsHeaders, json, runInBackground } from '../_shared/http.ts';
import { contactEmail, sendEmail } from '../_shared/email.ts';
import { pauseConfirmationEmail } from '../_shared/billingReminderEmail.ts';
import { formatRubles, priceFor } from '../_shared/pricing.ts';
import { sendServiceLetters } from '../_shared/sendServiceLetters.ts';

const REASONS = new Set(['price', 'not_writing', 'missing_features', 'bugs', 'other_tool', 'other']);

Deno.serve(async (req) => {
  const cors = { ...corsHeaders(req), 'Access-Control-Allow-Methods': 'POST, PUT, OPTIONS' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST' && req.method !== 'PUT') return json(405, { error: 'method not allowed' }, cors);
  const isPause = req.method === 'PUT';

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    console.error('[cancel-subscription] missing env');
    return json(500, { error: 'server misconfigured' }, cors);
  }

  const token = bearer(req);
  if (!token) return json(401, { error: 'missing auth' }, cors);

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: { user }, error: userError } = await db.auth.getUser(token);
  if (userError || !user) return json(401, { error: 'invalid token' }, cors);

  const isResume = !isPause && new URL(req.url).searchParams.get('resume') === 'true';

  let reason: string | null = null;
  let comment: string | null = null;
  let months: unknown;
  if (!isResume) {
    try {
      const body = await req.json();
      if (typeof body?.reason === 'string' && REASONS.has(body.reason)) reason = body.reason;
      if (typeof body?.comment === 'string') comment = body.comment.trim().slice(0, 2000) || null;
      months = body?.months;
    } catch { /* тело необязательно */ }
  }

  // Причина — после успешного действия; сбой записи его не откатывает.
  const saveReason = async (plan: string) => {
    if (!reason) return;
    const { error } = await db.from('cancellation_reasons').insert({ user_id: user.id, reason, comment, plan });
    if (error) console.error('[cancel-subscription] reason insert failed:', error.message);
  };

  if (isPause) {
    if (months !== 0 && months !== 1 && months !== 2 && months !== 3) return json(400, { error: 'invalid_months' }, cors);
    const { data, error } = await db.rpc('set_subscription_pause', { p_user_id: user.id, p_months: months });
    if (error) {
      console.error('[cancel-subscription] pause failed:', error.message);
      return json(500, { error: 'db error' }, cors);
    }
    if (data.status !== 'paused' && data.status !== 'resumed') return json(409, { error: data.status }, cors);
    if (data.status === 'paused') {
      await saveReason('pro_pause');
      const to = contactEmail(user.email, data.billing_email);
      if (to) {
        const sum = formatRubles(Number(priceFor('pro', data.grandfathered)));
        runInBackground(sendEmail({ to, ...pauseConfirmationEmail(data.plan_expires_at, data.paused_until, sum) })
          .then((sent) => { if (!sent.ok) console.error('[cancel-subscription] pause letter failed:', sent.error); }));
      }
    }
    return json(200, { status: data.status, paused_until: data.paused_until }, cors);
  }

  const { data: profile, error: profileErr } = await db
    .from('profiles')
    .select('plan, plan_expires_at, recurring_inv_id, plan_interval')
    .eq('user_id', user.id)
    .single();
  if (profileErr || !profile) {
    console.error('[cancel-subscription] profile fetch failed:', profileErr?.message);
    return json(500, { error: 'db error' }, cors);
  }

  if (profile.plan !== 'pro') return json(422, { error: 'not_pro' }, cors);
  if (!profile.recurring_inv_id) return json(422, { error: 'no_recurring' }, cors);
  // После конца периода возобновление сразу списало бы карту: например, из вкладки, открытой до отмены паузы.
  if (isResume && profile.plan_expires_at && new Date(profile.plan_expires_at) <= new Date()) {
    return json(422, { error: 'period_ended' }, cors);
  }

  const { error: updateErr } = await db
    .from('profiles')
    .update({ cancel_at_period_end: !isResume })
    .eq('user_id', user.id);
  if (updateErr) {
    console.error('[cancel-subscription] update failed:', updateErr.message);
    return json(500, { error: 'db error' }, cors);
  }

  const { error: auditErr } = await db.from('admin_audit_log').insert({
    admin_id: SYSTEM_ADMIN_ID,
    admin_email: 'system',
    action: isResume ? 'subscription_resumed' : 'subscription_cancelled',
    target_user_id: user.id,
    payload: { plan_expires_at: profile.plan_expires_at, ...(reason ? { reason } : {}) },
  });
  if (auditErr) console.error('[cancel-subscription] audit failed:', auditErr.message);

  if (!isResume) await saveReason(profile.plan_interval === 'annual' ? 'pro_annual' : 'pro');

  // Письмо «автопродление отключено» — один раз за период. Не ушло — повторит service-letters.
  if (!isResume) runInBackground(sendServiceLetters(db, user.id));

  return json(200, { success: true, cancelled: !isResume, expires_at: profile.plan_expires_at }, cors);
});
