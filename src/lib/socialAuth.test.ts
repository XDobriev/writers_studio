// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('./supabase', () => ({ supabase: { functions: { invoke } } }));

import { hasStoredPdConsent, invokeSocialAuth, setPdConsent } from './socialAuth';
import { PD_CONSENT_REVISION } from '../../supabase/functions/_shared/pdConsent';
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
    expect(invoke).toHaveBeenCalledWith(`telegram-auth?pd_consent=1&pd_consent_revision=${PD_CONSENT_REVISION}`, { body: { id: '1' } });
    expect(hasStoredPdConsent()).toBe(false);
  });

  it('старый отложенный редирект сохраняет прежнюю редакцию', async () => {
    sessionStorage.setItem('pd_consent', '1');
    await invokeSocialAuth('telegram-auth', {});
    expect(invoke).toHaveBeenCalledWith('telegram-auth?pd_consent=1&pd_consent_revision=2026-12-08', { body: {} });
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

  // Всё это показывается на форме входа. Новые коды из функций добавлять и сюда.
  it.each([
    'auth_date expired',
    'invalid telegram signature',
    'vk token invalid',
    'user_id mismatch',
    'vk api unreachable',
    'email conflict: account exists with different provider',
    'auth lookup failed',
    'account creation failed',
    'account update failed',
    'login link generation failed',
    'server misconfigured',
    'supabase env is not set',
  ])('код «%s» отдаёт по-русски', async (code) => {
    const context = new Response(JSON.stringify({ error: code }), { status: 401 });
    invoke.mockResolvedValue({ data: null, error: { message: 'non-2xx', context } });
    expect((await invokeSocialAuth('telegram-auth', {})).error).toMatch(/[а-яё]/);
  });

  it.each([
    'Failed to send a request to the Edge Function',
    'Edge Function returned a non-2xx status code',
  ])('ошибку вызова без ответа функции «%s» отдаёт по-русски', async (message) => {
    invoke.mockResolvedValue({ data: null, error: { message } });
    expect((await invokeSocialAuth('vk-auth', {})).error).toMatch(/[а-яё]/);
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
