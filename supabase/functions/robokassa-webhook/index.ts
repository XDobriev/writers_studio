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
import { md5hex, timingSafeEqual } from '../_shared/crypto.ts';
import { text } from '../_shared/http.ts';
import { isPaidPlan, minPrice } from '../_shared/pricing.ts';
import { parseAmount } from '../_shared/robokassa.ts';
import { activateRobokassaPayment } from '../_shared/activateRobokassaPayment.ts';

// OutSum:InvId:Password2:Shp_param1=val1:… (Shp_* по алфавиту)
function buildSignatureString(outSum: string, invId: string, password2: string, shp: Record<string, string>): string {
  const shpParts = Object.entries(shp).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`);
  return [outSum, invId, password2, ...shpParts].join(':');
}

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

  const expectedSig = md5hex(buildSignatureString(outSum, invId, password2, { Shp_plan: shpPlan, Shp_user_id: shpUserId }));
  if (!timingSafeEqual(expectedSig.toLowerCase(), signatureValue.toLowerCase())) {
    // Ожидаемую подпись НЕ логируем: это валидная подпись для присланных параметров.
    console.error(`[robokassa-webhook] bad signature invId=${invId}`);
    return text(200, 'BAD SIGN');
  }

  if (!isPaidPlan(shpPlan)) {
    console.error('[robokassa-webhook] unknown plan:', shpPlan);
    return text(200, `ERROR: unknown plan`);
  }

  // Нижняя граница суммы (ранняя цена). В тест-режиме BILLING_TEST_AMOUNT легитимно ниже.
  if (!isTest) {
    const paid = parseAmount(outSum);
    if (Number.isNaN(paid) || paid + 0.01 < minPrice(shpPlan)) {
      console.error('[robokassa-webhook] OutSum below plan minimum, not activating', { shpPlan, paid, invId });
      return text(200, 'ERROR: amount below plan price');
    }
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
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
