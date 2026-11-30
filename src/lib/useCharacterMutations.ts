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
import {
  characterOutboxKey,
  getOutboxItem,
  hasOutboxItemSync,
  newClientUuid,
  queueOfflineDelete,
  upsertOutboxItem,
} from './offlineStore';

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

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

  // Всё, что выведено из списка персонажей и живёт под другими ключами:
  // поиск, бэклинки, POV-бейджи «Структуры», состав главы в правой панели.
  const invalidateCharacterDerived = useCallback((b: string) => {
    void queryClient.invalidateQueries({ queryKey: ['character-search', b] });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.matchableCharacters(b) });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterPovMap(b) });
    void queryClient.invalidateQueries({ queryKey: ['chapter-members'] });
  }, [queryClient]);

  const onCreate = useCallback(async () => {
    if (!bookId || !userId || creatingRef.current) return;
    creatingRef.current = true;
    const position = characters?.length ?? 0;
    try {
      if (offlineNow()) {
        const now = new Date().toISOString();
        const id = newClientUuid();
        const localChar: Character = {
          id,
          book_id: bookId,
          user_id: userId,
          name: '',
          role: 'protagonist',
          age: null,
          quote: '',
          appearance: '',
          personality: '',
          interior_life: '',
          exterior_life: '',
          gap: '',
          backstory: '',
          notes: '',
          position,
          avatar_url: null,
          aliases: [],
          created_at: now,
          updated_at: now,
        };
        // При hasNextPage не мутируем длину загруженных серверных страниц, чтобы не сбить
        // offset пагинации; реактивный оверлей useOutboxBookItems сразу покажет персонажа в UI.
        if (!hasNextPage) {
          queryClient.setQueryData<InfiniteData<Character[]>>(QUERY_KEYS.characters(bookId), (prev) =>
            charInfiniteAppend(prev, localChar),
          );
        }
        await upsertOutboxItem({
          id: characterOutboxKey(id),
          kind: 'character_create',
          entityId: id,
          bookId,
          payload: {
            id,
            name: '',
            role: 'protagonist',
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
          },
          queuedAt: Date.now(),
        });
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
      invalidateCharacterDerived(bookId);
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
  }, [bookId, userId, characters, hasNextPage, offlineNow, queryClient, onCreated, onError, onPlanLimit, invalidateCharacterDerived]);

  const onDeleteConfirmed = useCallback(async (characterId: string) => {
    if (!characters || !bookId) return;
    cancelSave(characterId);
    const outboxKey = characterOutboxKey(characterId);
    const queuedInOutbox = hasOutboxItemSync(outboxKey) || Boolean(await getOutboxItem(outboxKey));
    const useOfflinePath = offlineNow() || queuedInOutbox;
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
      await queueOfflineDelete({
        id: outboxKey,
        kind: 'character_delete',
        entityId: characterId,
        bookId,
        queuedAt: Date.now(),
      });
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
      invalidateCharacterDerived(bookId);
      onDeleted(remaining, characterId);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    }
  }, [characters, bookId, offlineNow, queryClient, cancelSave, onDeleted, onError, invalidateCharacterDerived, hasNextPage]);

  // Ошибка не откатывает набранное: кэш остаётся оптимистичным, а вызывающий
  // useDebouncedSave вернёт патч в очередь и повторит запись.
  const onUpdate = useCallback(async (id: string, patch: CharacterPatch): Promise<{ character?: Character; offline: boolean }> => {
    if (!bookId) return { offline: false };
    const outboxKey = characterOutboxKey(id);
    const queuedInOutbox = hasOutboxItemSync(outboxKey) || Boolean(await getOutboxItem(outboxKey));
    if (offlineNow() || queuedInOutbox) {
      await upsertOutboxItem({
        id: outboxKey,
        kind: 'character_update',
        entityId: id,
        bookId,
        patch,
        queuedAt: Date.now(),
      });
      return { offline: true };
    }
    let updated: Character;
    try {
      updated = await updateCharacter(id, patch);
    } catch (err) {
      if (offlineNow()) {
        await upsertOutboxItem({
          id: outboxKey,
          kind: 'character_update',
          entityId: id,
          bookId,
          patch,
          queuedAt: Date.now(),
        });
        return { offline: true };
      }
      throw err;
    }
    queryClient.setQueryData<InfiniteData<Character[]>>(
      QUERY_KEYS.characters(bookId),
      (prev) => charInfiniteConfirm(prev, updated, patch),
    );
    if (patch.name !== undefined || patch.aliases !== undefined || patch.role !== undefined) {
      invalidateCharacterDerived(bookId);
    }
    if (patch.name !== undefined || patch.aliases !== undefined) {
      void syncCharacterAcrossAllChapters(updated, bookId)
        .then(() => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterCharactersAll() }))
        .catch((e: unknown) => onError(e instanceof Error ? `Упоминания в главах не обновились: ${e.message}` : 'Упоминания в главах не обновились'));
    }
    return { character: updated, offline: false };
  }, [bookId, offlineNow, queryClient, invalidateCharacterDerived, onError]);

  return { onCreate, onUpdate, onDeleteConfirmed };
}
