// Вызов telegram-auth / vk-auth. Согласие передаётся параметром URL, а не в теле:
// прежняя версия telegram-auth отклоняет лишние поля, а параметр игнорирует.
import { supabase } from './supabase';
import { hasStoredPdConsent, setPdConsent } from './pdConsent';

export { hasStoredPdConsent, setPdConsent };

export async function invokeSocialAuth(name: 'telegram-auth' | 'vk-auth', body: object): Promise<{ tokenHash: string | null; error: string | null }> {
  const consent = hasStoredPdConsent();
  setPdConsent(false);
  const { data, error } = await supabase.functions.invoke(consent ? `${name}?pd_consent=1` : name, { body });
  if (error) {
    let detail = error.message as string;
    try {
      const res = await (error.context as Response | undefined)?.json() as { error?: string } | undefined;
      if (res?.error) detail = res.error;
    } catch { /* тело не JSON */ }
    console.error(`[${name}] edge function error:`, detail);
    return { tokenHash: null, error: detail };
  }
  const tokenHash = (data as { token_hash?: string } | null)?.token_hash ?? null;
  return { tokenHash, error: tokenHash ? null : `${name}: token_hash отсутствует` };
}
