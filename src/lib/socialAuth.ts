// Вызов telegram-auth / vk-auth. Согласие передаётся параметром URL, а не в теле:
// прежняя версия telegram-auth отклоняет лишние поля, а параметр игнорирует.
import { supabase } from './supabase';
import { hasStoredPdConsent, setPdConsent, storedPdConsentRevision } from './pdConsent';

export { hasStoredPdConsent, setPdConsent };

// Ответы telegram-auth / vk-auth и supabase-js приходят по-английски, а показываются на форме входа.
// Коды consent_required и registration_closed переводит translateAuthError: на них завязана форма.
const SERVER_FAILURE = 'Вход не удался из-за ошибки на нашей стороне. Повторите позже или войдите по почте.';
const VK_NOT_CONFIRMED = 'VK не подтвердил вход. Попробуйте ещё раз.';
const SOCIAL_ERRORS: Record<string, string> = {
  'auth_date expired': 'Данные входа из Telegram устарели. Нажмите кнопку входа ещё раз.',
  'invalid telegram signature': 'Не удалось проверить данные из Telegram. Попробуйте войти ещё раз.',
  'vk token invalid': VK_NOT_CONFIRMED,
  'user_id mismatch': VK_NOT_CONFIRMED,
  'vk api unreachable': 'VK сейчас не отвечает. Повторите позже или войдите по почте.',
  'email conflict: account exists with different provider': 'Аккаунт с этим адресом создан другим способом входа. Войдите тем способом, которым регистрировались.',
  'auth lookup failed': SERVER_FAILURE,
  'account creation failed': SERVER_FAILURE,
  'account update failed': SERVER_FAILURE,
  'login link generation failed': SERVER_FAILURE,
  'server misconfigured': SERVER_FAILURE,
  'supabase env is not set': SERVER_FAILURE,
  'Edge Function returned a non-2xx status code': SERVER_FAILURE,
  'Failed to send a request to the Edge Function': 'Нет связи с сервером. Проверьте интернет и повторите.',
};

export async function invokeSocialAuth(name: 'telegram-auth' | 'vk-auth', body: object): Promise<{ tokenHash: string | null; error: string | null }> {
  const consent = storedPdConsentRevision();
  setPdConsent(false);
  const { data, error } = await supabase.functions.invoke(consent ? `${name}?pd_consent=1&pd_consent_revision=${encodeURIComponent(consent)}` : name, { body });
  if (error) {
    let detail = error.message as string;
    try {
      const res = await (error.context as Response | undefined)?.json() as { error?: string } | undefined;
      if (res?.error) detail = res.error;
    } catch { /* тело не JSON */ }
    console.error(`[${name}] edge function error:`, detail);
    return { tokenHash: null, error: SOCIAL_ERRORS[detail] ?? detail };
  }
  const tokenHash = (data as { token_hash?: string } | null)?.token_hash ?? null;
  return { tokenHash, error: tokenHash ? null : `${name}: token_hash отсутствует` };
}
