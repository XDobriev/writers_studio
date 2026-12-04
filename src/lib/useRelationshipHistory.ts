import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listRelationshipEvents, createRelationshipEvent, updateRelationshipEvent, deleteRelationshipEvent,
  type RelationshipEvent, type RelationshipEventInput,
} from './relationships';
import { isNavigatorOffline } from './useOnlineStatus';

export const relationshipEventsKey = (bookId: string) => ['relationship-events', bookId] as const;

export function useRelationshipHistory(
  bookId: string | undefined,
  userId: string | undefined,
  enabled: boolean,
  isOfflineSession = false,
) {
  const client = useQueryClient();
  const key = relationshipEventsKey(bookId ?? '');
  // Быстрая перезагрузка может восстановить кэш до последней записи persister.
  const query = useQuery({ queryKey: key, queryFn: () => listRelationshipEvents(bookId!), enabled: !!bookId && enabled, staleTime: 60_000, refetchOnMount: 'always' });
  const offlineNow = () => isNavigatorOffline() || isOfflineSession;

  const save = async (relationshipId: string, input: RelationshipEventInput, id?: string) => {
    if (!bookId || !userId) throw new Error('Войдите в аккаунт, чтобы сохранить изменение.');
    if (offlineNow()) throw new Error('Изменение связей доступно при подключении к сети.');
    const event = id
      ? await updateRelationshipEvent(id, input)
      : await createRelationshipEvent(bookId, userId, relationshipId, input);
    client.setQueryData<RelationshipEvent[]>(key, (prev) => [...(prev ?? []).filter((e) => e.id !== event.id), event]);
  };

  const remove = async (id: string) => {
    if (offlineNow()) throw new Error('Изменение связей доступно при подключении к сети.');
    await deleteRelationshipEvent(id);
    client.setQueryData<RelationshipEvent[]>(key, (prev) => prev?.filter((e) => e.id !== id));
  };

  return { ...query, save, remove };
}
