// Проба Pro на 7 дней: когда включается сама и что о ней сказать автору. Описание — docs/features/payments.md.
import type { QueryClient } from '@tanstack/react-query';
import { OFFLINE_OUTBOX_EVENT } from './offlineStore';
import { canStartTrial, hasPaidSubscription, isTrialActive, type Profile, type StartTrialResult } from './profiles';
import { QUERY_KEYS } from './queries';
import type { Book } from './supabase';

/** Тот же порог проверяет RPC start_auto_trial. */
export const AUTO_TRIAL_WORDS = 500;
const ENDED_NOTICE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Автор начал работать всерьёз: свою книгу пишет или принёс готовую. Учебная и чужие не в счёт. */
export function startsAutoTrial(book: Pick<Book, 'user_id' | 'is_sample' | 'words' | 'imported_words'>, userId: string): boolean {
  if (book.user_id !== userId || book.is_sample) return false;
  return book.words >= AUTO_TRIAL_WORDS || (book.imported_words > 0 && book.words > 0);
}

/** Истёкший Pro не подходит: у него свои сообщения о продлении. */
export function canAutoStartTrial(profile: Profile | null | undefined): boolean {
  return profile?.plan === 'free' && canStartTrial(profile);
}

/** Проба включена на сервере: сразу открыть возможности Pro и отправить записи, которые отклонил лимит. */
export function applyTrial(queryClient: QueryClient, userId: string, trial: StartTrialResult): void {
  queryClient.setQueryData<Profile | null>(QUERY_KEYS.profile(userId), (prev) => prev ? {
    ...prev,
    trial_started_at: trial.trial_started_at,
    trial_ends_at: trial.trial_ends_at,
    trial_used: trial.trial_used,
  } : prev);
  void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.profile(userId) });
  window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT));
}

export interface TrialNoticeState {
  kind: 'active' | 'ended';
  endsAt: string;
}

/** Что показать на полке и в обзоре книги. О давно закончившейся пробе не напоминаем. */
export function trialNotice(profile: Profile | null | undefined, now: Date = new Date()): TrialNoticeState | null {
  const endsAt = profile?.trial_ends_at;
  if (!endsAt || hasPaidSubscription(profile, now)) return null;
  if (isTrialActive(profile, now)) return { kind: 'active', endsAt };
  // Истёкший платный Pro важнее закончившейся когда-то пробы.
  if (profile.plan !== 'free') return null;
  return now.getTime() - Date.parse(endsAt) < ENDED_NOTICE_DAYS * DAY_MS ? { kind: 'ended', endsAt } : null;
}

const dismissedKey = (userId: string, kind: TrialNoticeState['kind']) => `trial_notice_${kind}_${userId}`;

export function isTrialNoticeDismissed(userId: string, kind: TrialNoticeState['kind']): boolean {
  try { return localStorage.getItem(dismissedKey(userId, kind)) !== null; } catch { return false; }
}

export function dismissTrialNotice(userId: string, kind: TrialNoticeState['kind']): void {
  try { localStorage.setItem(dismissedKey(userId, kind), '1'); } catch { /* приватный режим */ }
}
