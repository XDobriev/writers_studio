// Тело запроса к founder-letter. Рассылка ручная, поэтому без тела ничего не делаем:
//   {"dry_run": true}                        — кому ушло бы письмо (число и user_id), без отправки;
//   {"send": true}                           — отправить всем кандидатам (каждому один раз);
//   {"test_user_id": "<uuid>", "dry_run"?}   — одно проверочное письмо на адрес пользователя.
import { parseRetentionRequest } from './retentionRequest.ts';

export type FounderLetterRequest =
  | { mode: 'preview' }
  | { mode: 'send' }
  | { mode: 'test'; userId: string; dryRun: boolean }
  | { mode: 'invalid' };

export function parseFounderLetterRequest(raw: string): FounderLetterRequest {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { mode: 'invalid' };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { mode: 'invalid' };
  const keys = Object.keys(body).sort().join(',');
  const b = body as Record<string, unknown>;
  if (keys === 'send') return b.send === true ? { mode: 'send' } : { mode: 'invalid' };
  if (keys === 'dry_run') return b.dry_run === true ? { mode: 'preview' } : { mode: 'invalid' };
  if ('test_user_id' in b) {
    const r = parseRetentionRequest(raw);
    return r.mode === 'test' ? r : { mode: 'invalid' };
  }
  return { mode: 'invalid' };
}
