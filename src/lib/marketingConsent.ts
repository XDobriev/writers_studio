// Письма о книге: вопрос, согласие, почта для вошедших через Telegram и VK, отписка. Пишется только серверными
// функциями. Описание — docs/features/letters-consent.md.
import type { Profile } from './profiles';
import { canAutoStartTrial, startsAutoTrial } from './proTrial';
import { supabase, type Book } from './supabase';

/** Вошедшим через Telegram и VK писать некуда: адрес их аккаунта служебный. */
export function needsContactEmail(user: { email?: string } | null | undefined): boolean {
  return !!user?.email && /\.local$/i.test(user.email);
}

/**
 * Пора спросить о письмах: в своей книге 500 слов или импорт, о письмах человек ещё ничего не решал.
 * Проба, которая вот-вот включится сама, важнее: вопрос появится вместе с её карточкой.
 */
export function shouldAskLetters(
  profile: Profile | null | undefined,
  books: readonly Pick<Book, 'user_id' | 'is_sample' | 'words' | 'imported_words'>[] | undefined,
  userId: string,
): boolean {
  // Строго null: в профиле из старого кэша этих полей ещё нет, и ответ неизвестен.
  if (!profile || profile.marketing_consent || profile.letters_answered_at !== null || profile.marketing_consent_at !== null) return false;
  if (canAutoStartTrial(profile) || isAnsweredHere(userId)) return false;
  return (books ?? []).some((b) => startsAutoTrial(b, userId));
}

const answeredKey = (userId: string) => `letters_question_${userId}`;

function isAnsweredHere(userId: string): boolean {
  try { return localStorage.getItem(answeredKey(userId)) !== null; } catch { return false; }
}

/** На этом устройстве вопрос не вернётся: сразу после ответа страница может открыться со старым профилем из кэша. */
export function markLettersAnswered(userId: string): void {
  try { localStorage.setItem(answeredKey(userId), '1'); } catch { /* приватный режим */ }
}

/** Ответили в другой вкладке: вопрос на экране устарел, и отказ в нём отозвал бы только что данное согласие. */
export function onLettersAnsweredElsewhere(userId: string, listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === answeredKey(userId)) listener(); };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

/** «Не нужно»: вопрос не вернётся, даже если ответ не дошёл до сервера. */
export function declineLetters(userId: string): void {
  markLettersAnswered(userId);
  answerLetters(false).catch(() => { /* на другом устройстве спросим ещё раз */ });
}

export async function answerLetters(consent: boolean): Promise<void> {
  const { error } = await supabase.rpc('answer_letters', { p_consent: consent });
  if (error) throw error;
}

const CONTACT_ERRORS: Record<string, string> = {
  invalid_email: 'Проверьте адрес почты.',
  rate_limit: 'За сутки уже отправлено несколько писем. Проверьте «Спам» или попробуйте завтра.',
};

/** Письмо со ссылкой подтверждения. Бросает Error с готовым текстом для автора. */
export async function requestContactEmail(email: string): Promise<void> {
  const { error } = await supabase.functions.invoke('confirm-contact-email', { body: { email } });
  if (!error) return;
  let code = '';
  try {
    code = ((await (error as { context: Response }).context.json()) as { error?: string }).error ?? '';
  } catch { /* тело ответа недоступно (офлайн, сбой сети) */ }
  throw new Error(CONTACT_ERRORS[code] ?? 'Письмо не отправилось. Проверьте соединение и попробуйте ещё раз.');
}

/** false — ссылка устарела, заменена новой или письма уже отключены. */
export async function confirmContactEmail(token: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('confirm_contact_email', { p_token: token });
  if (error) throw error;
  return data === true;
}

/** false — такого токена нет. */
export async function unsubscribeMarketing(token: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('unsubscribe_marketing', { p_token: token });
  if (error) throw error;
  return data === true;
}
