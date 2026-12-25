// Проверочное письмо рассылки ({"test_user_id"}): одному пользователю на его адрес, без отметок
// об отправке. Общее для retention-email, weekly-report и founder-letter.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { contactEmail, sendEmail } from './email.ts';
import { json } from './http.ts';

export type TestRecipient = { email: string; unsubscribeToken: string; name: string };

/** Адресат проверочного письма; Response — готовый отказ. */
export async function testRecipient(db: SupabaseClient, userId: string): Promise<TestRecipient | Response> {
  const { data: auth, error: authErr } = await db.auth.admin.getUserById(userId);
  const user = auth?.user;
  if (authErr || !user) return json(404, { error: 'user not found or email not deliverable' });

  const { data } = await db.from('profiles').select('unsubscribe_token, contact_email, display_name').eq('user_id', userId).maybeSingle();
  const profile = data as { unsubscribe_token?: string; contact_email?: string | null; display_name?: string | null } | null;
  // Вошедшим через Telegram и VK письма идут на подтверждённую почту, как и в самих рассылках.
  const email = contactEmail(user.email, profile?.contact_email);
  if (!email) return json(404, { error: 'user not found or email not deliverable' });
  const unsubscribeToken = profile?.unsubscribe_token;
  if (!unsubscribeToken) return json(409, { error: 'no unsubscribe token' });

  // Как public.letters_name в базе: Telegram и VK кладут имя в first_name.
  const meta = user.user_metadata ?? {};
  const name = [profile?.display_name, meta.full_name, meta.name, meta.first_name]
    .map((v) => String(v ?? '').trim()).find(Boolean) ?? email.split('@')[0];
  return { email, unsubscribeToken, name };
}

/** dry_run — только тема, иначе отправка. preview и delivered — поля ответа конкретной функции. */
export async function deliverTest(
  tag: string,
  mail: Parameters<typeof sendEmail>[0],
  dryRun: boolean,
  { preview = {}, delivered = {} }: { preview?: Record<string, unknown>; delivered?: Record<string, unknown> } = {},
): Promise<Response> {
  if (dryRun) return json(200, { test: true, dry_run: true, subject: mail.subject, ...preview });
  const res = await sendEmail(mail);
  if (!res.ok) {
    console.error(`[${tag}] test send failed:`, res.error);
    return json(502, { error: 'send failed' });
  }
  return json(200, { test: true, sent: true, subject: mail.subject, ...delivered });
}
