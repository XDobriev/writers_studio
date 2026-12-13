import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useIsOfflineSession } from './auth';
import type { MutationEnv } from './offlineMutations';
import { isNavigatorOffline } from './useOnlineStatus';

/**
 * Окружение офлайн-мутаций книги: офлайн-сессию берёт из контекста авторизации, а не из параметра.
 * Забытый параметр молча включал бы онлайн-путь: правка ушла бы в сеть, а не в очередь.
 */
export function useMutationEnv(bookId: string | undefined): MutationEnv | null {
  const queryClient = useQueryClient();
  const isOfflineSession = useIsOfflineSession();
  return useMemo(
    () => (bookId ? { queryClient, bookId, isOfflineSession } : null),
    [queryClient, bookId, isOfflineSession],
  );
}

/** «Сети нет прямо сейчас» — для действий, которые нельзя отложить в очередь. Вызывать в момент действия. */
export function useOfflineNow(): () => boolean {
  const isOfflineSession = useIsOfflineSession();
  return useCallback(() => isNavigatorOffline() || isOfflineSession, [isOfflineSession]);
}
