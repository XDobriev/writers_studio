// Галочка согласия на обработку ПДн переживает редирект Telegram в той же вкладке.
// Из зависимостей только список редакций, без клиента Supabase: модуль нужен telegramCallback.ts, который выполняется до создания клиента.
import { LEGACY_PD_CONSENT_REVISION, PD_CONSENT_REVISION } from '../../supabase/functions/_shared/pdConsent';
const KEY = 'pd_consent';

export function setPdConsent(given: boolean): void {
  try {
    if (given) sessionStorage.setItem(KEY, PD_CONSENT_REVISION);
    else sessionStorage.removeItem(KEY);
  } catch { /* хранилище недоступно: новый аккаунт через соцсеть не создастся */ }
}

export function storedPdConsentRevision(): string | null {
  try {
    const value = sessionStorage.getItem(KEY);
    if (value === '1' || value === LEGACY_PD_CONSENT_REVISION) return LEGACY_PD_CONSENT_REVISION;
    return value === PD_CONSENT_REVISION ? value : null;
  } catch {
    return null;
  }
}

export function hasStoredPdConsent(): boolean {
  return storedPdConsentRevision() !== null;
}
