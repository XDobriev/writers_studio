import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from './profiles';

const { rpc, invoke } = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: { rpc, functions: { invoke } } }));
import { declineLetters, needsContactEmail, requestContactEmail, shouldAskLetters } from './marketingConsent';

const profile = (over: Partial<Profile> = {}) => ({
  plan: 'free', plan_expires_at: null, trial_used: true, trial_started_at: '2026-12-01T00:00:00Z', trial_ends_at: null,
  marketing_consent: false, marketing_consent_at: null, letters_answered_at: null, ...over,
}) as Profile;
const book = (over = {}) => ({ user_id: 'u1', is_sample: false, words: 500, imported_words: 0, ...over });
const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  rpc.mockReset().mockResolvedValue({ error: null });
  invoke.mockReset();
});

describe('когда спрашиваем о письмах', () => {
  it('в своей книге 500 слов или импорт', () => {
    expect(shouldAskLetters(profile(), [book()], 'u1')).toBe(true);
    expect(shouldAskLetters(profile(), [book({ words: 40, imported_words: 40 })], 'u1')).toBe(true);
    expect(shouldAskLetters(profile(), [book({ words: 499 })], 'u1')).toBe(false);
    expect(shouldAskLetters(profile(), [book({ is_sample: true }), book({ user_id: 'u2' })], 'u1')).toBe(false);
    expect(shouldAskLetters(profile(), undefined, 'u1')).toBe(false);
  });

  it('один раз: любое прежнее решение о письмах закрывает вопрос', () => {
    const at = '2026-12-20T00:00:00Z';
    expect(shouldAskLetters(profile({ marketing_consent: true }), [book()], 'u1')).toBe(false);
    expect(shouldAskLetters(profile({ marketing_consent_at: at }), [book()], 'u1')).toBe(false);
    expect(shouldAskLetters(profile({ letters_answered_at: at }), [book()], 'u1')).toBe(false);
  });

  it('молчим, пока профиля нет или он из старого кэша без ответа', () => {
    expect(shouldAskLetters(null, [book()], 'u1')).toBe(false);
    expect(shouldAskLetters(profile({ letters_answered_at: undefined }), [book()], 'u1')).toBe(false);
  });

  it('ждём пробу, которая включится сама', () => {
    expect(shouldAskLetters(profile({ trial_used: false, trial_started_at: null }), [book()], 'u1')).toBe(false);
  });

  it('отказ без сети на этом устройстве всё равно закрывает вопрос', async () => {
    rpc.mockResolvedValue({ error: new Error('offline') });
    declineLetters('u1');
    expect(rpc).toHaveBeenCalledWith('answer_letters', { p_consent: false });
    expect(shouldAskLetters(profile(), [book()], 'u1')).toBe(false);
    expect(shouldAskLetters(profile(), [book({ user_id: 'u2' })], 'u2')).toBe(true);
  });
});

it('почта нужна только тем, у кого адрес аккаунта служебный', () => {
  expect(needsContactEmail({ email: 'tg-1@telegram.local' })).toBe(true);
  expect(needsContactEmail({ email: 'anna@local.ru' })).toBe(false);
  expect(needsContactEmail(null)).toBe(false);
});

it('причину отказа называет по коду ответа, а без ответа говорит о соединении', async () => {
  const failed = (body: unknown) => ({ error: { context: { json: async () => body } } });
  invoke.mockResolvedValueOnce(failed({ error: 'rate_limit' }));
  await expect(requestContactEmail('a@b.ru')).rejects.toThrow('несколько писем');
  invoke.mockResolvedValueOnce(failed({ error: 'invalid_email' }));
  await expect(requestContactEmail('a@b.ru')).rejects.toThrow('Проверьте адрес');
  invoke.mockResolvedValueOnce({ error: new Error('fetch failed') });
  await expect(requestContactEmail('a@b.ru')).rejects.toThrow('Проверьте соединение');
});
