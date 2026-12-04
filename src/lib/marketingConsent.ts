// Согласие на письма с советами и напоминаниями. Пишется только серверными функциями
// (20261204093556_marketing_consent.sql).
import { supabase } from './supabase';

export async function setMarketingConsent(consent: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_marketing_consent', { p_consent: consent });
  if (error) throw error;
}

/** false — такого токена нет. */
export async function unsubscribeMarketing(token: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('unsubscribe_marketing', { p_token: token });
  if (error) throw error;
  return data === true;
}
