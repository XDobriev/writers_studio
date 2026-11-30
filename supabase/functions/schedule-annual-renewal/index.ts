import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { bearer, clientIp, corsHeaders, json } from '../_shared/http.ts';
import { formatRubles, priceFor, RECURRING_CONSENT_VERSION, recurringConsentText } from '../_shared/pricing.ts';

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' }, cors);

  const token = bearer(req);
  if (!token) return json(401, { error: 'missing auth' }, cors);
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return json(500, { error: 'server misconfigured' }, cors);

  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data: { user }, error: userError } = await db.auth.getUser(token);
  if (userError || !user) return json(401, { error: 'invalid token' }, cors);

  const request = await req.json().catch(() => null);
  const renewalAt: unknown = request?.renewal_at;
  const amount: unknown = request?.amount;
  if (typeof renewalAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(renewalAt)
    || !Number.isFinite(Date.parse(renewalAt))) {
    return json(400, { error: 'invalid_renewal_date' }, cors);
  }

  const regular = Number(priceFor('pro_annual', false));
  const early = Number(priceFor('pro_annual', true));
  if (amount !== null && request?.consent !== true) return json(400, { error: 'consent_required' }, cors);
  if (amount !== null && amount !== regular && amount !== early) return json(409, { error: 'terms_changed' }, cors);

  const date = new Date(renewalAt).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
  const consentText = amount === null ? null
    : `${recurringConsentText('pro_annual')}. Сумма ${formatRubles(amount)} в год, начиная с ${date}.`;
  const { data, error } = await db.rpc('schedule_annual_pro_renewal', {
    p_user_id: user.id,
    p_expected_expiry: renewalAt,
    p_amount: amount,
    p_expected_grandfathered: amount === null || regular === early ? null : amount === early,
    p_consent_version: RECURRING_CONSENT_VERSION,
    p_consent_text: consentText,
    p_ip: clientIp(req),
    p_user_agent: req.headers.get('user-agent')?.slice(0, 500) ?? null,
  });
  if (error) {
    console.error('[schedule-annual-renewal]', error.message);
    return json(500, { error: 'db error' }, cors);
  }
  if (data?.status === 'scheduled' || data?.status === 'cancelled') return json(200, data, cors);
  return json(409, { error: data?.status ?? 'not_eligible' }, cors);
});
