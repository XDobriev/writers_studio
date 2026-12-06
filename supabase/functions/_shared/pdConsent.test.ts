import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { hasPdConsent, PD_CONSENT_REVISION } from './pdConsent';
import { newUserMessage } from './newUserMessage';

describe('hasPdConsent', () => {
  it.each([
    ['https://x.supabase.co/functions/v1/vk-auth?pd_consent=1', true],
    ['https://x.supabase.co/functions/v1/vk-auth', false],
    ['https://x.supabase.co/functions/v1/vk-auth?pd_consent=0', false],
  ])('%s → %s', (url, expected) => {
    expect(hasPdConsent(url)).toBe(expected);
  });
});

describe('newUserMessage', () => {
  it('сообщает способ и время без персональных данных', () => {
    expect(newUserMessage('vk', '2026-12-05T09:00:00Z')).toBe('Новая регистрация (VK), 05.12.2026, 12:00:00');
  });
});

describe('PD_CONSENT_REVISION', () => {
  it('входит в серверный список редакций в миграции handle_new_user_profile', () => {
    const sql = readFileSync('supabase/migrations/20261206130000_pd_consent_known_revisions.sql', 'utf8');
    expect(sql).toContain(`'${PD_CONSENT_REVISION}'`);
  });
});
