import { useCallback, useEffect, useRef } from 'react';
import { useChapterContent } from './queries';
import { useChapterVersioning } from './useChapterVersioning';
import { useRecoveredChapterContent, type ChapterAutosave } from './useChapterAutosave';
import { watchChapter, type ExternalTextListener, type ExternalTextSource } from './chapterSignal';

interface ChapterSessionOptions {
  chapterId: string | null;
  bookId: string | undefined;
  /** updated_at главы из списка глав — точка отсчёта для решения о локальном черновике. */
  updatedAt: string | null | undefined;
  userId: string | undefined;
  isPro: boolean;
  onVersionCreated?: () => void;
  /** Вызывается при переходе на другую главу до снимка версии прежней (например, flush очереди). */
  onBeforeSwitch?: () => void;
}

/**
 * Сессия письма одной главы поверх общего автосохранения страницы (Editor, Focus, Split).
 *
 * Скрывает: загрузку текста главы, восстановление несохранённого черновика,
 * версии по тарифу (снимок при смене главы и по ходу письма), отслеживание текста
 * для версий и постановку правки в автосохранение. Возвращает текст для редактора,
 * готовность (до неё редактор не засевается), `onSeed` (редактор получил этот текст —
 * точка отсчёта для блокировки) и обработчик правки.
 */
export function useChapterSession(autosave: ChapterAutosave, {
  chapterId,
  bookId,
  updatedAt,
  userId,
  isPro,
  onVersionCreated,
  onBeforeSwitch,
}: ChapterSessionOptions) {
  const { data } = useChapterContent(chapterId ?? undefined, bookId);
  const { content, ready } = useRecoveredChapterContent(chapterId, data, updatedAt, autosave, { userId, isPro });
  // Редактор вызывает onSeed из своего эффекта в том же коммите, где получил текст.
  const dataRef = useRef(data);
  dataRef.current = data;
  const { trackShownChapter, refreshShownChapter } = autosave;
  // Редактор подписывается на текст, переписанный не здесь.
  const listenersRef = useRef(new Set<ExternalTextListener>());
  const onExternalText = useCallback<ExternalTextSource>((listener) => {
    listenersRef.current.add(listener);
    return () => { listenersRef.current.delete(listener); };
  }, []);
  const refresh = useCallback(() => {
    if (!chapterId) return;
    void refreshShownChapter(chapterId, (html) => {
      let taken = false;
      for (const listener of listenersRef.current) taken = listener(chapterId, html) || taken;
      return taken;
    });
  }, [chapterId, refreshShownChapter]);
  useEffect(() => (chapterId ? watchChapter(chapterId, refresh) : undefined), [chapterId, refresh]);
  const onSeed = useCallback(() => {
    const shown = dataRef.current;
    if (!chapterId || shown?.id !== chapterId) return;
    trackShownChapter(chapterId, shown);
    // Текст мог прийти из кэша, отставшего от сервера.
    refresh();
  }, [chapterId, trackShownChapter, refresh]);
  const { onContentTracked, onChapterSwitch } = useChapterVersioning({ chapterId, userId, isPro, onVersionCreated });

  const beforeSwitchRef = useRef(onBeforeSwitch);
  beforeSwitchRef.current = onBeforeSwitch;
  const lastIdRef = useRef<string | null>(null);
  // Порядок эффектов важен: снимок прежней главы читает отслеживаемый текст
  // до того, как следующий эффект перезапишет его текстом новой главы.
  useEffect(() => {
    if (lastIdRef.current && lastIdRef.current !== chapterId) {
      beforeSwitchRef.current?.();
      onChapterSwitch(lastIdRef.current);
    }
    lastIdRef.current = chapterId;
  }, [chapterId, onChapterSwitch]);
  useEffect(() => { onContentTracked(content); }, [content, onContentTracked]);

  const { scheduleContent } = autosave;
  const onEdit = useCallback((html: string) => {
    if (!chapterId) return;
    onContentTracked(html);
    scheduleContent(chapterId, html);
  }, [chapterId, onContentTracked, scheduleContent]);

  /**
   * Удаляемой главе снимок при уходе с неё не нужен. Возвращает откат на случай,
   * если удаление не удалось и глава осталась открытой.
   */
  const skipSwitchSnapshot = useCallback((id: string): (() => void) => {
    if (lastIdRef.current !== id) return () => {};
    lastIdRef.current = null;
    return () => {
      if (lastIdRef.current === null) lastIdRef.current = id;
    };
  }, []);

  return { content, ready, onSeed, onEdit, onExternalText, skipSwitchSnapshot };
}
