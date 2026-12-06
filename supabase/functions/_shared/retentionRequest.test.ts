import { describe, expect, it } from 'vitest';
import { parseRetentionRequest } from './retentionRequest.ts';
import { retentionEmail } from './retentionEmail.ts';

const ID = '123e4567-e89b-12d3-a456-426614174000';

describe('parseRetentionRequest', () => {
  it('пустое тело и {} — боевая рассылка', () => {
    expect(parseRetentionRequest('')).toEqual({ mode: 'batch' });
    expect(parseRetentionRequest('  ')).toEqual({ mode: 'batch' });
    expect(parseRetentionRequest('{}')).toEqual({ mode: 'batch' });
  });
  it('test_user_id включает тестовый режим', () => {
    expect(parseRetentionRequest(JSON.stringify({ test_user_id: ID }))).toEqual({ mode: 'test', userId: ID, dryRun: false });
    expect(parseRetentionRequest(JSON.stringify({ test_user_id: ID, dry_run: true }))).toEqual({ mode: 'test', userId: ID, dryRun: true });
  });
  it('мусор не превращается в боевую рассылку', () => {
    for (const raw of ['not json', '[]', 'null', '{"test_user_id":"x"}', '{"test_user_id":1}', `{"test_user_id":"${ID}","dry_run":"yes"}`, '{"dry_run":true}']) {
      expect(parseRetentionRequest(raw)).toEqual({ mode: 'invalid' });
    }
  });
});

describe('retentionEmail', () => {
  it('название книги в теме и ссылка отписки в письме', () => {
    const url = 'https://avtorstudio.com/unsubscribe?token=abc';
    const m = retentionEmail('Анна', 'Тихий дом', url);
    expect(m.subject).toBe('«Тихий дом» ждёт вас');
    expect(m.html).toContain('Тихий дом');
    expect(m.html).toContain(url);
    expect(m.plaintext).toContain(url);
  });
});
