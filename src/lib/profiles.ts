import { supabase, ensureAuthReady, storagePathFromPublicUrl } from './supabase';
import { optimizeImage, AVATAR_OPTS } from './imageOptimize';
import type { Tables } from './database.types';

export interface PlanLimits {
  maxBooks: number;
  maxCharacters: number;
  maxTimelineEvents: number;
  maxArticles: number;
  canExportRich: boolean;
}

type EffectivePlan = 'free' | 'pro' | 'lifetime';

export type PlanFields = {
  plan: string;
  plan_expires_at: string | null;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  trial_used?: boolean;
  renewal_pending?: boolean;
  cancel_at_period_end?: boolean;
};

function isRenewalPending(profile: PlanFields | null | undefined): boolean {
  return profile?.plan === 'pro' && profile.renewal_pending === true && !profile.cancel_at_period_end;
}

/**
 * Пользователь с уже оплаченной активной подпиской (lifetime или активный pro).
 * Используется при чекауте (LandingPricingSection, usePostAuthRedirect) и в UI подписки:
 * пользователь с активным триалом (plan = 'free', trial_ends_at > now) НЕ имеет платной подписки
 * и может в любой момент оформить Pro или Lifetime.
 */
export function hasPaidSubscription(profile: PlanFields | null | undefined, now: Date = new Date()): boolean {
  if (!profile) return false;
  if (profile.plan === 'lifetime') return true;
  if (profile.plan !== 'pro') return false;
  return isRenewalPending(profile) || profile.plan_expires_at === null || new Date(profile.plan_expires_at) > now;
}

/**
 * Активен ли 7-дневный пробный период Pro (Reverse Trial).
 * Истинен, если у пользователя нет оплаченной подписки, но trial_ends_at в будущем.
 */
export function isTrialActive(profile: PlanFields | null | undefined, now: Date = new Date()): boolean {
  if (!profile || hasPaidSubscription(profile, now)) return false;
  return Boolean(profile.trial_ends_at && new Date(profile.trial_ends_at) > now);
}

/**
 * Может ли пользователь активировать 7-дневный пробный период Pro в 1 клик.
 * Разрешено 1 раз на аккаунт для пользователей без активного платного тарифа или триала.
 */
export function canStartTrial(profile: PlanFields | null | undefined, now: Date = new Date()): boolean {
  if (!profile) return false;
  if (profile.trial_used || profile.trial_started_at) return false;
  return !isPaidPlan(profile, now);
}

/**
 * Единственный источник «доступны ли возможности Pro» на фронте. Зеркалит SQL public.is_paid:
 * lifetime — всегда; pro — пока plan_expires_at в будущем (NULL у pro = бессрочный грант админа);
 * активный Reverse Trial — пока trial_ends_at в будущем.
 * Pro сохраняется при сверке уже начатого списания за текущий период.
 */
export function isPaidPlan(profile: PlanFields | null | undefined, now: Date = new Date()): boolean {
  if (!profile) return false;
  return hasPaidSubscription(profile, now) || isTrialActive(profile, now);
}

/** План с учётом срока и текущего списания. */
export function effectivePlan(profile: PlanFields | null | undefined, now: Date = new Date()): EffectivePlan {
  if (!profile || !isPaidPlan(profile, now)) return 'free';
  return profile.plan === 'lifetime' ? 'lifetime' : 'pro';
}

/** Лимиты Free зеркалят триггер enforce_free_plan_limits (последняя версия — 20261207180000). maxBooks — свои книги, демо считается отдельно. */
export function getPlanLimits(profile: PlanFields | null | undefined, now: Date = new Date()): PlanLimits {
  // undefined — профиль ещё не пришёл. Количество всё равно держит база (plan_limit), а отказ на клиенте
  // показал бы платящему окно покупки. Экспорт сервер не проверяет, поэтому он остаётся закрытым.
  if (profile === undefined) return { ...planLimits(true), canExportRich: false };
  return planLimits(isPaidPlan(profile, now));
}

/** Те же лимиты, когда известен только факт оплаты (тариф владельца чужой книги). */
export function planLimits(isPaid: boolean): PlanLimits {
  if (!isPaid) {
    return { maxBooks: 1, maxCharacters: 3, maxTimelineEvents: 10, maxArticles: 10, canExportRich: false };
  }
  return { maxBooks: Infinity, maxCharacters: Infinity, maxTimelineEvents: Infinity, maxArticles: Infinity, canExportRich: true };
}

/** Ошибка серверного лимита Free: RAISE 'plan_limit' USING ERRCODE 'P0001' (PostgrestError или DbError). */
export function isPlanLimitError(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const code = 'code' in e ? e.code : undefined;
  const message = 'message' in e ? e.message : undefined;
  return code === 'P0001' && typeof message === 'string' && message.includes('plan_limit');
}

// Частичная выборка из БД (Tables<'profiles'>); user_dictionary — non-null (контракт приложения).
export type Profile = Pick<
  Tables<'profiles'>,
  | 'user_id'
  | 'plan'
  | 'plan_expires_at'
  | 'onboarded_at'
  | 'grandfathered'
  | 'recurring_inv_id'
  | 'cancel_at_period_end'
  | 'billing_attempts'
  | 'display_name'
  | 'avatar_url'
  | 'checklist_dismissed_at'
  | 'first_export_at'
  | 'trial_started_at'
  | 'trial_ends_at'
  | 'trial_used'
> & Partial<Pick<Tables<'profiles'>, 'plan_interval' | 'annual_renewal_at' | 'annual_renewal_amount'
  | 'marketing_consent' | 'marketing_consent_at' | 'letters_answered_at' | 'offers_consent' | 'contact_email' | 'contact_email_pending'
  | 'paused_until'>>
  & { user_dictionary: string[]; renewal_pending?: boolean };

/** Pro истёк, а автосписание не прошло: счёт есть, попытки были. Подписку не продлили. */
export function isRenewalFailed(
  profile: (PlanFields & { recurring_inv_id: string | null; billing_attempts: number }) | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!profile || profile.plan !== 'pro' || !profile.plan_expires_at) return false;
  return !profile.cancel_at_period_end && !isRenewalPending(profile)
    && new Date(profile.plan_expires_at) <= now && !!profile.recurring_inv_id && profile.billing_attempts > 0;
}

/**
 * Пауза подписки (RPC set_subscription_pause): 'paused' — дата списания впереди; 'due' — наступила или
 * автор вернулся раньше, ждём списания; 'failed' — списание после паузы не прошло.
 * Что пауза относится к текущему периоду и карте, держит триггер в базе.
 */
export interface SubscriptionPause {
  until: string;
  state: 'paused' | 'due' | 'failed';
}

/** День по Москве: по нему планировщик решает, пора ли списывать. */
const moscowDay = (date: Date) => date.toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });

function subscriptionPause(profile: EntitlementProfile | null | undefined, now: Date): SubscriptionPause | null {
  if (!profile || profile.plan !== 'pro' || !profile.paused_until || !profile.plan_expires_at) return null;
  if (!profile.recurring_inv_id || profile.cancel_at_period_end || isRenewalPending(profile)) return null;
  const until = profile.paused_until;
  if ((profile.billing_attempts ?? 0) > 0 && new Date(profile.plan_expires_at) <= now) return { until, state: 'failed' };
  return { until, state: moscowDay(new Date(until)) > moscowDay(now) ? 'paused' : 'due' };
}

export interface Entitlements {
  /** План с учётом срока и триала (effectivePlan). Истёкший pro и отсутствие профиля — 'free'. */
  plan: EffectivePlan;
  /** Единственный ответ «доступны ли возможности Pro»: plan !== 'free' (зеркалит is_paid). */
  isPro: boolean;
  limits: PlanLimits;
  planExpiresAt: string | null;
  planInterval: 'monthly' | 'annual';
  annualRenewal: { date: string; amount: number } | null;
  isTrial: boolean;
  trialEndsAt: string | null;
  grandfathered: boolean;
  hasRecurring: boolean;
  renewalFailed: boolean;
  renewalPending: boolean;
  cancelAtPeriodEnd: boolean;
  pause: SubscriptionPause | null;
}

type EntitlementProfile = PlanFields & Partial<Pick<Profile,
  'plan_interval' | 'annual_renewal_at' | 'annual_renewal_amount' | 'grandfathered' | 'recurring_inv_id' | 'billing_attempts'
  | 'paused_until'>>;

/** Все факты о тарифном доступе из профиля (null/undefined — как Free без подписки, о лимитах — см. getPlanLimits). Чистая функция. */
export function deriveEntitlements(profile: EntitlementProfile | null | undefined, now: Date = new Date()): Entitlements {
  const plan = effectivePlan(profile, now);
  return {
    plan,
    isPro: plan !== 'free',
    limits: getPlanLimits(profile, now),
    planExpiresAt: profile?.plan_expires_at ?? null,
    planInterval: profile?.plan_interval === 'annual' ? 'annual' : 'monthly',
    annualRenewal: profile?.annual_renewal_at && profile.annual_renewal_amount != null
      ? { date: profile.annual_renewal_at, amount: profile.annual_renewal_amount }
      : null,
    isTrial: isTrialActive(profile, now),
    trialEndsAt: profile?.trial_ends_at ?? null,
    grandfathered: profile?.grandfathered ?? false,
    hasRecurring: Boolean(profile?.recurring_inv_id),
    renewalFailed: profile
      ? isRenewalFailed({ ...profile, recurring_inv_id: profile.recurring_inv_id ?? null, billing_attempts: profile.billing_attempts ?? 0 }, now)
      : false,
    renewalPending: isRenewalPending(profile),
    cancelAtPeriodEnd: profile?.cancel_at_period_end ?? false,
    pause: subscriptionPause(profile, now),
  };
}

export interface StartTrialResult {
  trial_started_at: string;
  trial_ends_at: string;
  trial_used: boolean;
}

export async function startProTrial(): Promise<StartTrialResult> {
  const { data, error } = await supabase.rpc('start_pro_trial');
  if (error) throw error;
  return data as unknown as StartTrialResult;
}

/** Проба без нажатия кнопки. null — сервер не нашёл в книгах 500 слов или импорта либо проба уже была. */
export async function startAutoTrial(): Promise<StartTrialResult | null> {
  const { data, error } = await supabase.rpc('start_auto_trial');
  if (error) throw error;
  return data as unknown as StartTrialResult | null;
}

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('user_id, plan, plan_expires_at, onboarded_at, user_dictionary, grandfathered, recurring_inv_id, cancel_at_period_end, billing_attempts, display_name, avatar_url, checklist_dismissed_at, first_export_at, trial_started_at, trial_ends_at, trial_used, plan_interval, annual_renewal_at, annual_renewal_amount, paused_until, renewal_pending, marketing_consent, marketing_consent_at, letters_answered_at, offers_consent, contact_email, contact_email_pending')
    .eq('user_id', userId)
    .single()
    .overrideTypes<Profile, { merge: false }>();
  // PGRST116 — строки нет: это ответ, а не сбой. Остальное бросаем, чтобы React Query
  // повторил запрос, а не закэшировал null (null = «free» → неверные лимиты и пейволлы).
  if (error) {
    if (error.code === 'PGRST116') return null;
    throw error;
  }
  return data ?? null;
}

export async function getLifetimeSlotsRemaining(): Promise<number | null> {
  const { data, error } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', 'lifetime_slots_remaining')
    .maybeSingle();
  if (error) {
    console.error('[profiles] getLifetimeSlotsRemaining failed:', error.message);
    return null;
  }
  return data ? parseInt(data.value, 10) : null;
}

export async function addWordToDictionary(userId: string, word: string): Promise<void> {
  const { error } = await supabase.rpc('append_user_dictionary_word', {
    p_user_id: userId,
    p_word: word.toLowerCase(),
  });
  if (error) throw error;
}

export async function removeWordFromDictionary(userId: string, word: string): Promise<void> {
  const { error } = await supabase.rpc('remove_user_dictionary_word', {
    p_user_id: userId,
    p_word: word,
  });
  if (error) throw error;
}

export async function getRegistrationOpen(): Promise<boolean> {
  const { data, error } = await supabase
    .from('feature_flags')
    .select('enabled')
    .eq('key', 'registration_open')
    .maybeSingle();
  if (error) {
    console.error('[profiles] getRegistrationOpen failed:', error.message);
    return true;
  }
  return data?.enabled ?? true;
}

/** Все шаги чеклиста пройдены. Метрика активации — не путать с dismissChecklist. */
export async function markOnboarded(userId: string): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({ onboarded_at: new Date().toISOString() })
    .eq('user_id', userId)
    .is('onboarded_at', null);
  if (error) console.error('[profiles] markOnboarded failed:', error.message);
}

/** Чеклист закрыт крестиком. Скрывает баннер, но активацией не считается. */
export async function dismissChecklist(userId: string): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({ checklist_dismissed_at: new Date().toISOString() })
    .eq('user_id', userId)
    .is('checklist_dismissed_at', null);
  if (error) console.error('[profiles] dismissChecklist failed:', error.message);
}

/** Первый успешный экспорт. Пишется один раз — `.is(null)` защищает от перезаписи. */
export async function markFirstExport(userId: string): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({ first_export_at: new Date().toISOString() })
    .eq('user_id', userId)
    .is('first_export_at', null);
  if (error) console.error('[profiles] markFirstExport failed:', error.message);
}

export async function updateProfile(
  userId: string,
  patch: { display_name?: string | null; avatar_url?: string | null },
): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update(patch)
    .eq('user_id', userId);
  if (error) throw error;
}

export async function updateDisplayName(userId: string, name: string): Promise<void> {
  await updateProfile(userId, { display_name: name.trim() || null });
}

export async function uploadAvatar(
  userId: string,
  file: File,
  previousAvatarUrl?: string | null,
): Promise<string> {
  await ensureAuthReady();
  const prepared = typeof createImageBitmap === 'function'
    ? await optimizeImage(file, AVATAR_OPTS).catch(() => file)
    : file;
  const ext = prepared.type === 'image/webp'
    ? 'webp'
    : (prepared.name.split('.').pop()?.toLowerCase() || 'jpg');
  const path = `${userId}/${Date.now()}.${ext}`;
  const { error: uploadError } = await supabase.storage
    .from('avatars')
    .upload(path, prepared, { upsert: true, contentType: prepared.type || file.type || 'image/jpeg' });
  if (uploadError) throw uploadError;
  const { data } = supabase.storage.from('avatars').getPublicUrl(path);
  await updateProfile(userId, { avatar_url: data.publicUrl });
  const oldPath = storagePathFromPublicUrl(previousAvatarUrl ?? null, 'avatars');
  if (oldPath && oldPath !== path && oldPath.startsWith(`${userId}/`)) {
    await supabase.storage.from('avatars').remove([oldPath]).catch(() => {});
  }
  return data.publicUrl;
}

export async function deleteAvatar(userId: string, avatarUrl: string): Promise<void> {
  await ensureAuthReady();
  // Сначала запись, потом файл: при сбое записи в профиле осталась бы ссылка на стёртую картинку.
  await updateProfile(userId, { avatar_url: null });
  const storagePath = storagePathFromPublicUrl(avatarUrl, 'avatars');
  if (storagePath && storagePath.startsWith(`${userId}/`)) {
    await supabase.storage.from('avatars').remove([storagePath]).catch(() => {});
  }
}
