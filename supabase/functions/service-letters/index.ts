// Служебные письма: приветствие, проба Pro, подписка (G-24, G-29, docs/email-map.md).
// Запуск: pg_cron каждый час 10:10–19:10 МСК (20261226120000), Bearer = CRON_SECRET. Деплой: --no-verify-jwt.
// Проверка доставки: тело {"samples": true} — пять писем с примерными датами на ящик студии, без записи в базу.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { timingSafeEqual } from '../_shared/crypto.ts';
import { sendEmail } from '../_shared/email.ts';
import { bearer, json } from '../_shared/http.ts';
import { sendServiceLetters } from '../_shared/sendServiceLetters.ts';
import { serviceLetterEmail, type ServiceLetter } from '../_shared/serviceLetters.ts';

const STUDIO_INBOX = 'hello@avtorstudio.com';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const cronSecret  = Deno.env.get('CRON_SECRET');
  if (!supabaseUrl || !serviceKey || !cronSecret || !Deno.env.get('RESEND_API_KEY')) {
    console.error('[service-letters] missing env');
    return json(500, { error: 'server misconfigured' });
  }
  const token = bearer(req);
  if (!token || !timingSafeEqual(token, cronSecret)) return json(401, { error: 'unauthorized' });

  const raw = (await req.text()).trim();
  if (raw && raw !== '{}') {
    let samples = false;
    try { samples = JSON.parse(raw)?.samples === true; } catch { /* не JSON */ }
    // Опечатка в проверочном запросе не должна запускать настоящую рассылку.
    return samples ? await sendSamples() : json(400, { error: 'bad request' });
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const counts = await sendServiceLetters(db);
  if (!counts) return json(500, { error: 'db error' });
  console.log(`[service-letters] done: sent=${counts.sent} failed=${counts.failed}`);
  return json(200, counts);
});

async function sendSamples(): Promise<Response> {
  const inDays = (n: number) => new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();
  const samples: ServiceLetter[] = [
    { letter: 'welcome', ends_at: inDays(0), variant: null },
    { letter: 'trial_started', ends_at: inDays(7), variant: 'auto' },
    { letter: 'trial_ending', ends_at: inDays(1), variant: null },
    { letter: 'renewal_cancelled', ends_at: inDays(20), variant: null },
    { letter: 'pro_ended', ends_at: inDays(0), variant: null },
  ];
  const counts = { sent: 0, failed: 0 };
  for (const sample of samples) {
    const res = await sendEmail({ to: STUDIO_INBOX, ...serviceLetterEmail(sample) });
    if (res.ok) counts.sent++;
    else {
      counts.failed++;
      console.error('[service-letters] sample failed:', res.error);
    }
  }
  return json(counts.failed ? 502 : 200, { samples: true, ...counts });
}
