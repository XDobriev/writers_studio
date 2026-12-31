import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { hasPdConsent, PD_CONSENT_REVISION } from './pdConsent';
import { newUserMessage } from './newUserMessage';

describe('hasPdConsent', () => {
  it.each([
    ['https://x.supabase.co/functions/v1/vk-auth?pd_consent=1', true],
    [`https://x.supabase.co/functions/v1/vk-auth?pd_consent=1&pd_consent_revision=${PD_CONSENT_REVISION}`, true],
    ['https://x.supabase.co/functions/v1/vk-auth?pd_consent=1&pd_consent_revision=2099-01-01', false],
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
  it('входит в серверный список редакций последней миграции handle_new_user_profile', () => {
    // Действует последнее определение функции: более ранний список уже ничего не решает.
    const latest = readdirSync('supabase/migrations').sort()
      .map((name) => readFileSync(`supabase/migrations/${name}`, 'utf8'))
      .filter((sql) => sql.includes('FUNCTION public.handle_new_user_profile'))
      .at(-1)!;
    const known = latest.match(/v_known_revisions constant text\[\] := ARRAY\[([^\]]*)\]/)?.[1];
    expect(known).toContain(`'${PD_CONSENT_REVISION}'`);
    // Прежняя редакция остаётся: вкладки со старой сборкой и ещё не задеплоенные функции шлют её.
    expect(known).toContain("'2026-12-05'");
  });
});
