/** Редакция текста /consent. Менять вместе с текстом: сохраняется в profiles.pd_consent_revision. */
export const PD_CONSENT_REVISION = '2026-12-31';
// Старый фронт отправлял только pd_consent=1. Не приписываем ему новую редакцию.
export const LEGACY_PD_CONSENT_REVISION = '2026-12-08';
export function consentRevisionFromUrl(url: string): string | null {
  const params = new URL(url).searchParams;
  if (params.get('pd_consent') !== '1') return null;
  const revision = params.get('pd_consent_revision') ?? LEGACY_PD_CONSENT_REVISION;
  return revision === PD_CONSENT_REVISION || revision === LEGACY_PD_CONSENT_REVISION ? revision : null;
}
export function hasPdConsent(url: string): boolean {
  return consentRevisionFromUrl(url) !== null;
}
