import { useEffect, useRef } from 'react';
import { useIsRestoring, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';

/** setDefaultOptions заменяет настройки целиком: без слияния пропадали срок кэша (7 дней) и правила повторов. */
function setQueriesEnabled(client: QueryClient, enabled: boolean) {
  const defaults = client.getDefaultOptions();
  client.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, enabled } });
}

// Сбрасывает кэш React Query при выходе/истечении сессии,
// чтобы запросы с протухшим токеном не долетали до рендера.
// В офлайн-сессии кэш сохраняем — пользователь продолжает работу с локальной книгой.
export function AuthQuerySync() {
  const { session, isOfflineSession } = useAuth();
  const queryClient = useQueryClient();
  const isRestoring = useIsRestoring();
  const wasSignedOut = useRef(false);
  useEffect(() => {
    if (!session && !isOfflineSession) {
      // enabled: false закрывает race condition:
      // новые запросы не стартуют пока сессии нет, уже летящие отменяются.
      // Повторяем clear после завершения асинхронного restoreClient, чтобы
      // старый кэш не гидрировался поверх пустой сессии.
      setQueriesEnabled(queryClient, false);
      queryClient.cancelQueries();
      queryClient.clear();
      wasSignedOut.current = true;
    } else {
      setQueriesEnabled(queryClient, true);
      // Запросы с явным `enabled` настройку выше перебивают: страница под окном «Сессия завершена»
      // всё равно спрашивает сервер, а RLS отвечает ей пустым списком, а не ошибкой. После входа
      // такой ответ считался бы свежим, и книга выглядела бы пустой.
      if (wasSignedOut.current) {
        wasSignedOut.current = false;
        queryClient.removeQueries();
      }
    }
  }, [session, isOfflineSession, isRestoring, queryClient]);
  return null;
}
