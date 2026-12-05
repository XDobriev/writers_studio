// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ supabase: { functions: { invoke } } }));

import { hasStoredPdConsent, invokeSocialAuth, setPdConsent } from './socialAuth';
import { captureTelegramCallback } from './telegramCallback';

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', '/login');
  invoke.mockReset().mockResolvedValue({ data: { token_hash: 'th' }, error: null });
});

describe('invokeSocialAuth', () => {
  it('передаёт согласие параметром URL, не меняя тело, и расходует его', async () => {
    setPdConsent(true);
    expect(await invokeSocialAuth('telegram-auth', { id: '1' })).toEqual({ tokenHash: 'th', error: null });
    expect(invoke).toHaveBeenCalledWith('telegram-auth?pd_consent=1', { body: { id: '1' } });
    expect(hasStoredPdConsent()).toBe(false);
  });

  it('без согласия параметра нет', async () => {
    await invokeSocialAuth('vk-auth', { user_id: 1 });
    expect(invoke).toHaveBeenCalledWith('vk-auth', { body: { user_id: 1 } });
  });

  it('возвращает код ошибки из ответа функции', async () => {
    const context = new Response(JSON.stringify({ error: 'consent_required' }), { status: 403 });
    invoke.mockResolvedValue({ data: null, error: { message: 'non-2xx', context } });
    expect(await invokeSocialAuth('vk-auth', {})).toEqual({ tokenHash: null, error: 'consent_required' });
  });
});

describe('согласие и загрузка страницы', () => {
  it('обычная загрузка сбрасывает оставшееся согласие', () => {
    setPdConsent(true);
    captureTelegramCallback();
    expect(hasStoredPdConsent()).toBe(false);
  });

  it('возврат из Telegram согласие сохраняет', () => {
    setPdConsent(true);
    window.history.replaceState(null, '', '/login?tg_state=s&id=1&auth_date=1&hash=h');
    captureTelegramCallback();
    expect(hasStoredPdConsent()).toBe(true);
  });
});
