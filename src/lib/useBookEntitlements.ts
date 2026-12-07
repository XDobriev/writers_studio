import { useAuth } from './auth';
import { isBookOwner } from './collaborators';
import { deriveEntitlements, planLimits, type PlanLimits } from './profiles';
import { useBook, useBookOwnerIsPaid, useProfile } from './queries';

/** Тариф владельца чужой книги; `unknown` — ответа нет (идёт запрос, нет сети, ошибка). */
export type OwnerPlan = 'paid' | 'free' | 'unknown';

/**
 * Что доступно внутри книги. Как и база (лимиты Free, хранение копий), решает тариф владельца.
 * Свой тариф действует в своей книге и пока тариф владельца неизвестен.
 * `ownerPlan` — null в своей книге. В чужой предлагать покупку Pro бесполезно, а говорить, что
 * владелец на бесплатном тарифе, можно только при `free`.
 */
export function useBookEntitlements(bookId: string | undefined): { isPro: boolean; limits: PlanLimits; ownerPlan: OwnerPlan | null } {
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);
  const { data: book } = useBook(bookId);
  const isShared = !!book && !!user && !isBookOwner(book, user.id);
  const { data: ownerIsPaid } = useBookOwnerIsPaid(isShared ? bookId : undefined);

  if (isShared && typeof ownerIsPaid === 'boolean') {
    return { isPro: ownerIsPaid, limits: planLimits(ownerIsPaid), ownerPlan: ownerIsPaid ? 'paid' : 'free' };
  }
  const own = deriveEntitlements(profile);
  return { isPro: own.isPro, limits: own.limits, ownerPlan: isShared ? 'unknown' : null };
}
