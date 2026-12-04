import { useCallback, useRef } from 'react';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import {
  createCharacter,
  deleteCharacter,
  updateCharacter,
  type Character,
  type CharacterPatch,
} from './characters';
import { isPlanLimitError } from './profiles';
import { syncCharacterAcrossAllChapters } from './crossrefs';
import { mergeConfirmed } from './cacheMerge';
import type { CharacterRelationship } from './relationships';
import { QUERY_KEYS } from './queries';
import { relationshipEventsKey } from './useRelationshipHistory';
import { invalidateCharacterDerived } from './chapterMutations';
import { newClientUuid } from './offlineStore';
import { offlineCharacters } from './offlineEntities';
import { isNavigatorOffline } from './useOnlineStatus';

// ─── InfiniteData helpers ────────────────────────────────────────────────────
// Чистые функции: единственное место, знающее о структуре InfiniteData<Character[]>.

export function charInfiniteUpdate(
  prev: InfiniteData<Character[]> | undefined,
  id: string,
  patch: Partial<Character>,
): InfiniteData<Character[]> | undefined {
  if (!prev) return prev;
  return { ...prev, pages: prev.pages.map((page) => page.map((c) => (c.id === id ? { ...c, ...patch } as Character : c))) };
}

// Подтверждение сервера без «эха»: поля, допечатанные за время запроса, не откатываются.
function charInfiniteConfirm(
  prev: InfiniteData<Character[]> | undefined,
  updated: Character,
  sent: CharacterPatch,
): InfiniteData<Character[]> | undefined {
  if (!prev) return prev;
  return { ...prev, pages: prev.pages.map((page) => page.map((c) => (c.id === updated.id ? mergeConfirmed(c, updated, sent as Partial<Character>) : c))) };
}

function charInfiniteAppend(
  prev: InfiniteData<Character[]> | undefined,
  created: Character,
): InfiniteData<Character[]> {
  if (!prev) return { pages: [[created]], pageParams: [0] };
  const pages = [...prev.pages];
  pages[pages.length - 1] = [...pages[pages.length - 1], created];
  return { ...prev, pages };
}

function charInfiniteRemove(
  prev: InfiniteData<Character[]> | undefined,
  id: string,
): InfiniteData<Character[]> | undefined {
  if (!prev) return prev;
  return { ...prev, pages: prev.pages.map((page) => page.filter((c) => c.id !== id)) };
}

interface UseCharacterMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  characters: Character[] | undefined;
  hasNextPage?: boolean;
  isOfflineSession?: boolean;
  cancelSave: (id?: string) => void;
  onError: (msg: string) => void;
  onCreated: (id: string) => void;
  onDeleted: (remaining: Character[], deletedId: string) => void;
  /** Серверный лимит Free (plan_limit) при создании — вызывающий показывает пейволл. */
  onPlanLimit?: () => void;
}

export function useCharacterMutations({
  bookId,
  userId,
  characters,
  hasNextPage,
  isOfflineSession = false,
  cancelSave,
  onError,
  onCreated,
  onDeleted,
  onPlanLimit,
}: UseCharacterMutationsOptions) {
  const queryClient = useQueryClient();
  const creatingRef = useRef(false);
  const offlineNow = useCallback(() => isNavigatorOffline() || isOfflineSession, [isOfflineSession]);

  const invalidateDerived = useCallback(
    (b: string) => invalidateCharacterDerived(queryClient, b),
    [queryClient],
  );

  const onCreate = useCallback(async () => {
    if (!bookId || !userId || creatingRef.current) return;
    creatingRef.current = true;
    const position = characters?.length ?? 0;
    try {
      if (offlineNow()) {
        const id = newClientUuid();
        const payload = {
          id,
          name: '',
          role: 'protagonist' as const,
          position,
          age: null,
          quote: '',
          appearance: '',
          personality: '',
          interior_life: '',
          exterior_life: '',
          gap: '',
          backstory: '',
          notes: '',
          avatar_url: null,
          aliases: [],
        };
        const localChar: Character = offlineCharacters.toRow(payload, {
          bookId,
          userId,
          createdAt: new Date().toISOString(),
        });
        // При hasNextPage не мутируем длину загруженных серверных страниц, чтобы не сбить
        // offset пагинации; реактивный оверлей useOutboxBookItems сразу покажет персонажа в UI.
        if (!hasNextPage) {
          queryClient.setQueryData<InfiniteData<Character[]>>(QUERY_KEYS.characters(bookId), (prev) =>
            charInfiniteAppend(prev, localChar),
          );
        }
        await offlineCharacters.queueCreate(bookId, payload);
        onCreated(id);
        return;
      }

      const created = await createCharacter(bookId, userId, {
        name: '',
        role: 'protagonist',
        position,
      });
      if (hasNextPage) {
        // Аппенд в последнюю ЗАГРУЖЕННУЮ страницу сломал бы getNextPageParam
        // (offset = сумма длин страниц в кэше) — при недогруженных страницах
        // следующий fetchNextPage пропустит один реальный персонаж.
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.characters(bookId) });
      } else {
        queryClient.setQueryData<InfiniteData<Character[]>>(QUERY_KEYS.characters(bookId), (prev) =>
          charInfiniteAppend(prev, created),
        );
      }
      // Шаг онбординга «добавить персонажа» считается из БД — сбрасываем закэшированный факт.
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.hasAnyCharacter(userId) });
      invalidateDerived(bookId);
      onCreated(created.id);
    } catch (e) {
      if (isPlanLimitError(e) && onPlanLimit) {
        onPlanLimit();
        return;
      }
      onError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    } finally {
      creatingRef.current = false;
    }
  }, [bookId, userId, characters, hasNextPage, offlineNow, queryClient, onCreated, onError, onPlanLimit, invalidateDerived]);

  const onDeleteConfirmed = useCallback(async (characterId: string) => {
    if (!characters || !bookId) return;
    cancelSave(characterId);
    const useOfflinePath = offlineNow() || await offlineCharacters.isQueued(characterId);
    if (useOfflinePath) {
      const remaining = characters.filter((c) => c.id !== characterId);
      // При hasNextPage не укорачиваем серверную страницу до 49 — оверлей скроет удалённого персонажа.
      if (!hasNextPage) {
        queryClient.setQueryData<InfiniteData<Character[]>>(QUERY_KEYS.characters(bookId), (prev) =>
          charInfiniteRemove(prev, characterId),
        );
      }
      queryClient.setQueryData<CharacterRelationship[]>(QUERY_KEYS.relationships(bookId), (prev) =>
        prev ? prev.filter((r) => r.char_a_id !== characterId && r.char_b_id !== characterId) : prev,
      );
      await offlineCharacters.queueDelete(bookId, characterId);
      onDeleted(remaining, characterId);
      return;
    }
    try {
      await deleteCharacter(characterId);
      const remaining = characters.filter((c) => c.id !== characterId);
      if (hasNextPage) {
        // Не укорачиваем страницу до 49: это сделало бы ещё не загруженных персонажей недоступными.
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.characters(bookId) });
      } else {
        queryClient.setQueryData<InfiniteData<Character[]>>(QUERY_KEYS.characters(bookId), (prev) => charInfiniteRemove(prev, characterId));
      }
      queryClient.setQueryData<CharacterRelationship[]>(QUERY_KEYS.relationships(bookId), (prev) =>
        prev ? prev.filter((r) => r.char_a_id !== characterId && r.char_b_id !== characterId) : prev
      );
      void queryClient.invalidateQueries({ queryKey: relationshipEventsKey(bookId) });
      invalidateDerived(bookId);
      onDeleted(remaining, characterId);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    }
  }, [characters, bookId, offlineNow, queryClient, cancelSave, onDeleted, onError, invalidateDerived, hasNextPage]);

  // Ошибка не откатывает набранное: кэш остаётся оптимистичным, а вызывающий
  // useDebouncedSave вернёт патч в очередь и повторит запись.
  const onUpdate = useCallback(async (id: string, patch: CharacterPatch): Promise<{ character?: Character; offline: boolean }> => {
    if (!bookId) return { offline: false };
    if (offlineNow() || await offlineCharacters.isQueued(id)) {
      await offlineCharacters.queueUpdate(bookId, id, { patch });
      return { offline: true };
    }
    let updated: Character;
    try {
      updated = await updateCharacter(id, patch);
    } catch (err) {
      // Сеть пропала во время запроса — правка не теряется, а уходит в очередь.
      if (offlineNow()) {
        await offlineCharacters.queueUpdate(bookId, id, { patch });
        return { offline: true };
      }
      throw err;
    }
    queryClient.setQueryData<InfiniteData<Character[]>>(
      QUERY_KEYS.characters(bookId),
      (prev) => charInfiniteConfirm(prev, updated, patch),
    );
    if (patch.name !== undefined || patch.aliases !== undefined || patch.role !== undefined) {
      invalidateDerived(bookId);
    }
    if (patch.name !== undefined || patch.aliases !== undefined) {
      void syncCharacterAcrossAllChapters(updated, bookId)
        .then(() => Promise.all([
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterCharactersAll() }),
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterMembersAll() }),
        ]))
        .catch((e: unknown) => onError(e instanceof Error ? `Упоминания в главах не обновились: ${e.message}` : 'Упоминания в главах не обновились'));
    }
    return { character: updated, offline: false };
  }, [bookId, offlineNow, queryClient, invalidateDerived, onError]);

  return { onCreate, onUpdate, onDeleteConfirmed };
}
