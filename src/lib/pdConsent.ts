// Галочка согласия на обработку ПДн переживает редирект Telegram в той же вкладке.
// Без зависимостей: модуль нужен telegramCallback.ts, который выполняется до создания клиента Supabase.
const KEY = 'pd_consent';

export function setPdConsent(given: boolean): void {
  try {
    if (given) sessionStorage.setItem(KEY, '1');
    else sessionStorage.removeItem(KEY);
  } catch { /* хранилище недоступно: новый аккаунт через соцсеть не создастся */ }
}

export function hasStoredPdConsent(): boolean {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
