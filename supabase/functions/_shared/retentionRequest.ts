// Тело запроса к retention-email. Без тела — боевая рассылка (cron).
// С test_user_id — одно проверочное письмо на адрес самого пользователя: без выборки
// по неактивности и согласию, без отметки retention_email_sent_at. dry_run — только собрать письмо.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RetentionRequest =
  | { mode: 'batch' }
  | { mode: 'test'; userId: string; dryRun: boolean }
  | { mode: 'invalid' };

export function parseRetentionRequest(raw: string): RetentionRequest {
  if (!raw.trim()) return { mode: 'batch' };
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { mode: 'invalid' };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { mode: 'invalid' };
  const { test_user_id: id, dry_run: dry } = body as Record<string, unknown>;
  if (id === undefined) return dry === undefined ? { mode: 'batch' } : { mode: 'invalid' };
  if (typeof id !== 'string' || !UUID_RE.test(id)) return { mode: 'invalid' };
  if (dry !== undefined && typeof dry !== 'boolean') return { mode: 'invalid' };
  return { mode: 'test', userId: id, dryRun: dry === true };
}
