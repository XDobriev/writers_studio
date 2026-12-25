// Отправка служебных писем, которым пора уйти: по расписанию (service-letters) и сразу после отмены
// подписки (cancel-subscription). Кому и когда — RPC claim_service_letters (20261226120000_service_letters.sql).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { sendEmail } from './email.ts';
import { serviceLetterEmail, type ServiceLetter } from './serviceLetters.ts';

type Claimed = ServiceLetter & { user_id: string; email: string };

/** null — выборка не удалась. cancelledBy — только письмо об отмене этому автору. */
export async function sendServiceLetters(db: SupabaseClient, cancelledBy?: string): Promise<{ sent: number; failed: number } | null> {
  const { data, error } = await db.rpc('claim_service_letters', cancelledBy ? { p_cancelled_by: cancelledBy } : {});
  if (error) {
    console.error('[service-letters] claim failed:', error.message);
    return null;
  }
  const counts = { sent: 0, failed: 0 };
  for (const row of (data ?? []) as Claimed[]) {
    const res = await sendEmail({ to: row.email, ...serviceLetterEmail(row) });
    if (res.ok) {
      counts.sent++;
      continue;
    }
    counts.failed++;
    console.error(`[service-letters] ${row.letter} send failed:`, res.error);
    const { error: releaseErr } = await db.rpc('release_service_letter', {
      p_user_id: row.user_id, p_letter: row.letter, p_ends_at: row.ends_at,
    });
    if (releaseErr) console.error('[service-letters] release failed:', releaseErr.message);
  }
  return counts;
}
