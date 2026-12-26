// supabase/functions/robokassa-webhook/index.ts
//
// Robokassa Result URL (ResultUrl1). POST application/x-www-form-urlencoded.
// Подпись: MD5(OutSum:InvId:Password2:Shp_plan=…:Shp_user_id=…). Ответ при успехе — OK{InvId},
// иначе Робокасса повторяет (4 раза с интервалом 1 мин).
//
// Вся активация — одна SQL-транзакция public.activate_payment (20261022000200_billing_core):
// захват confirmed_at, слот Lifetime (при исчерпании всё равно выдаёт и пишет
// lifetime_oversold), профиль (checkout перезаписывает recurring_inv_id/plan_interval,
// recurring только продлевает; Lifetime не понижается), audit. Сбой → откат всего →
// 500 → Робокасса повторит. Повторная доставка → 'duplicate' → OK без мутаций.
// Дочерний платёж за уже оплаченный/закрытый период (поздний успех отклонённой попытки,
// L-8) → 'duplicate_period': подписка не меняется, ответ OK, в фоне — возврат по OpKey
// и сообщение владельцу (_shared/duplicateRefund.ts).
//
// EMail из ResultURL (адрес, введённый на странице оплаты; в подпись не входит) сохраняется
// в profiles.billing_email — по нему пишем пользователям Telegram/VK (B-1).
//
// Secrets: ROBOKASSA_PASSWORD2 (TEST_PASSWORD2 в тест-режиме), ROBOKASSA_MERCHANT_LOGIN,
// ROBOKASSA_PASSWORD3 (возврат дубля), GRANDFATHERING_ENDS_AT (необязателен). Деплой: --no-verify-jwt.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { text } from '../_shared/http.ts';
import { isPaidPlan, minPrice } from '../_shared/pricing.ts';
import { parseAmount } from '../_shared/robokassa.ts';
import { activateRobokassaPayment } from '../_shared/activateRobokassaPayment.ts';
import { createRobokassaClient } from '../_shared/robokassaClient.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return text(405, 'method not allowed');

  const merchantLogin = Deno.env.get('ROBOKASSA_MERCHANT_LOGIN');
  const supabaseUrl   = Deno.env.get('SUPABASE_URL');
  const serviceKey    = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) {
    console.error('[robokassa-webhook] missing env');
    return text(200, 'ERROR: env not configured');
  }

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(await req.text());
  } catch {
    return text(200, 'ERROR: cannot read body');
  }

  const outSum         = params.get('OutSum') ?? '';
  const invId          = params.get('InvId') ?? '';
  const signatureValue = params.get('SignatureValue') ?? '';
  const shpPlan        = params.get('Shp_plan') ?? '';
  const shpUserId      = params.get('Shp_user_id') ?? '';
  const payerEmail     = params.get('EMail')?.trim() ?? '';

  // IsTest только из env: иначе атакующий подставил бы тестовый пароль.
  const isTest = Deno.env.get('ROBOKASSA_IS_TEST') === 'true';
  const password2 = (isTest ? Deno.env.get('ROBOKASSA_TEST_PASSWORD2') : Deno.env.get('ROBOKASSA_PASSWORD2'))?.trim();
  if (!password2) {
    console.error('[robokassa-webhook] missing password2 for isTest=' + isTest);
    return text(200, 'ERROR: env not configured');
  }

  if (!outSum || !invId || !signatureValue || !shpPlan || !shpUserId) {
    console.error('[robokassa-webhook] missing params', { invId, shpPlan });
    return text(200, 'ERROR: missing params');
  }

  // Подпись: MD5(OutSum:InvId:Password2:Shp_plan=…:Shp_user_id=…), сравнение без учёта регистра.
  const robokassa = createRobokassaClient({ merchantLogin, password2, isTest });
  if (!robokassa.verifyResult({ outSum, invId, signatureValue, plan: shpPlan, userId: shpUserId })) {
    // Ожидаемую подпись НЕ логируем: это валидная подпись для присланных параметров.
    console.error(`[robokassa-webhook] bad signature invId=${invId}`);
    return text(200, 'BAD SIGN');
  }

  if (!isPaidPlan(shpPlan)) {
    console.error('[robokassa-webhook] unknown plan:', shpPlan);
    return text(200, `ERROR: unknown plan`);
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  // Нижняя граница суммы (ранняя цена). В тест-режиме BILLING_TEST_AMOUNT легитимно ниже.
  // У ссылки нет срока: выданную до повышения цены можно оплатить и после. Деньги уже списаны,
  // поэтому сумма ниже границы принимается, если счёт на неё выписали мы сами.
  const paid = parseAmount(outSum);
  if (!isTest && (Number.isNaN(paid) || paid + 0.01 < minPrice(shpPlan))) {
    const { data: invoice, error } = await db
      .from('payments').select('user_id, plan, amount').eq('inv_id', invId).maybeSingle();
    if (error) {
      console.error(`[robokassa-webhook] invoice read failed invId=${invId}:`, error.message);
      return text(500, 'ERROR: invoice read failed');
    }
    const invoiced = invoice?.user_id === shpUserId && invoice.plan === shpPlan
      && Math.abs(Number(invoice.amount) - paid) < 0.01;
    if (!invoiced) {
      console.error('[robokassa-webhook] OutSum below plan minimum, not activating', { shpPlan, paid, invId });
      return text(200, 'ERROR: amount below plan price');
    }
  }

  try {
    await activateRobokassaPayment(db,
      { invId, userId: shpUserId, plan: shpPlan, outSum, payerEmail },
      { supabaseUrl, serviceKey, merchantLogin, password2 },
    );
  } catch (error) {
    console.error(`[robokassa-webhook] activation failed invId=${invId}:`, error);
    return text(500, 'ERROR: activation failed');
  }

  return text(200, `OK${invId}`);
});
