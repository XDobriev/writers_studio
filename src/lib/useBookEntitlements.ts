import { useAuth } from './auth';
import { isBookOwner } from './collaborators';
import { deriveEntitlements, planLimits, type PlanLimits } from './profiles';
import { useBook, useBookOwnerIsPaid, useProfile } from './queries';

/**
 * Что доступно внутри книги. Как и база (лимиты Free, хранение копий), решает тариф владельца.
 * Свой тариф действует в своей книге и пока тариф владельца неизвестен (книга не загружена, нет сети).
 * `isShared` — книга чужая: предлагать покупку Pro здесь бесполезно.
 */
export function useBookEntitlements(bookId: string | undefined): { isPro: boolean; limits: PlanLimits; isShared: boolean } {
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);
  const { data: book } = useBook(bookId);
  const isShared = !!book && !!user && !isBookOwner(book, user.id);
  const { data: ownerIsPaid } = useBookOwnerIsPaid(isShared ? bookId : undefined);

  if (isShared && typeof ownerIsPaid === 'boolean') {
    return { isPro: ownerIsPaid, limits: planLimits(ownerIsPaid), isShared };
  }
  const own = deriveEntitlements(profile);
  return { isPro: own.isPro, limits: own.limits, isShared };
}
