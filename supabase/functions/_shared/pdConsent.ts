/** Новый аккаунт через соцсеть создаётся только после галочки согласия на форме регистрации. */
export function hasPdConsent(url: string): boolean {
  return new URL(url).searchParams.get('pd_consent') === '1';
}
