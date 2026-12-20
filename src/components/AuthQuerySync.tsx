import { useEffect, useRef } from 'react';
import { useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';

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
      // setDefaultOptions(enabled:false) закрывает race condition:
      // новые запросы не стартуют пока сессии нет, уже летящие отменяются.
      // Повторяем clear после завершения асинхронного restoreClient, чтобы
      // старый кэш не гидрировался поверх пустой сессии.
      queryClient.setDefaultOptions({ queries: { enabled: false } });
      queryClient.cancelQueries();
      queryClient.clear();
      wasSignedOut.current = true;
    } else {
      queryClient.setDefaultOptions({ queries: { enabled: true } });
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
