import { useCallback, useRef } from 'react';
import {
  articleCategories, resolveCategory, updateArticle,
  type Article, type ArticlePatch, type ArticlePayload,
} from './encyclopedia';
import { articlesAdapter, articlesMutations } from './offlineAdapters';
import { newClientUuid } from './offlineStore';
import { isPlanLimitError } from './profiles';
import { seenBefore, type SeenText } from './longText';
import { useMutationEnv } from './useMutationEnv';

interface UseArticleMutationsOptions {
  bookId: string | undefined;
  userId: string | undefined;
  articles: Article[] | undefined;
  cancelSave?: (id: string) => (() => void) | undefined;
  onError: (e: unknown) => void;
  /** Лимит Free увидел сервер: вызывающий показывает окно Pro. */
  onPlanLimit: () => void;
}

/** Мутации статей энциклопедии; сеть или очередь решает offlineMutations. */
export function useArticleMutations({
  bookId, userId, articles, cancelSave, onError, onPlanLimit,
}: UseArticleMutationsOptions) {
  const env = useMutationEnv(bookId);
  const creatingRef = useRef(false);

  const onCreate = useCallback(async (init: Partial<ArticlePayload> = {}): Promise<Article | undefined> => {
    if (!env || !userId || creatingRef.current) return undefined;
    creatingRef.current = true;
    try {
      const { row } = await articlesMutations.create(env, {
        userId,
        payload: {
          id: newClientUuid(), title: '', aliases: [], category: null, body: '', match_lowercase: true, ...init,
        },
      });
      return row;
    } catch (e) {
      if (isPlanLimitError(e)) onPlanLimit();
      else onError(e);
      return undefined;
    } finally {
      creatingRef.current = false;
    }
  }, [env, userId, onError, onPlanLimit]);

  /**
   * Кэш меняется на каждый ввод, запись уходит позже через `onUpdate` (debounce).
   * Возвращает, что описание показывало до этого ввода.
   */
  const patchLocal = useCallback((id: string, patch: ArticlePatch): SeenText | undefined => {
    if (!env) return undefined;
    const before = articlesAdapter.cache.find(env.queryClient, articlesAdapter.key(env.bookId), id);
    articlesMutations.patchCache(env, id, patch);
    return before && seenBefore('encyclopedia_articles', before, patch);
  }, [env]);

  // Настоящая ошибка набранное не откатывает: useDebouncedSave вернёт патч в очередь и повторит.
  const onUpdate = useCallback(async (id: string, patch: ArticlePatch, seen?: SeenText): Promise<{ offline: boolean }> => {
    if (!env) return { offline: false };
    const { offline } = await articlesMutations.update(env, id, patch, { optimistic: false, seen });
    // Список, прочитанный до записи, несёт прежний текст: и уже пришедший, и ещё летящий.
    const { queryClient } = env;
    const queryKey = articlesAdapter.key(env.bookId);
    const reading = queryClient.isFetching({ queryKey }) > 0;
    if (reading) await queryClient.cancelQueries({ queryKey });
    articlesMutations.patchCache(env, id, patch);
    if (reading) void queryClient.invalidateQueries({ queryKey });
    return { offline };
  }, [env]);

  /** Сбой бросает: его показывает окно подтверждения. */
  const onDeleteConfirmed = useCallback(async (id: string): Promise<void> => {
    if (!env) return;
    const restoreEdit = cancelSave?.(id);
    try {
      await articlesMutations.remove(env, id);
    } catch (e) {
      // Статья осталась, а с ней и правка, которую ещё не успели записать.
      restoreEdit?.();
      throw e;
    }
  }, [env, cancelSave]);

  /**
   * Имя уже существующей категории — слияние с ней. Возвращает итоговое имя, сбой бросает.
   * До вызова нужно записать начатые правки: они могут нести прежнюю категорию.
   */
  const onRenameCategory = useCallback(async (from: string, to: string): Promise<string> => {
    const list = articles ?? [];
    const name = resolveCategory(to, articleCategories(list).filter((c) => c !== from));
    if (!env || !name || name === from) return from;
    await articlesMutations.batch(
      env,
      list.filter((a) => a.category === from).map((a) => ({ id: a.id, patch: { category: name } })),
      { send: async (changes) => { await Promise.all(changes.map((c) => updateArticle(c.id, c.patch))); } },
    );
    return name;
  }, [env, articles]);

  return { onCreate, onUpdate, onDeleteConfirmed, onRenameCategory, patchLocal };
}
