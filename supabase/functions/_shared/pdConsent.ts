/** Новый аккаунт через соцсеть создаётся только после галочки согласия на форме регистрации. */
export function hasPdConsent(url: string): boolean {
  return new URL(url).searchParams.get('pd_consent') === '1';
}
/** Редакция текста /consent. Менять вместе с текстом: сохраняется в profiles.pd_consent_revision. */
export const PD_CONSENT_REVISION = '2026-12-05';
