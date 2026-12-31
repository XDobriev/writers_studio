import { useState, useEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { ChapterMeta, ChapterActions } from './chapters';
import { isSaveShortcut } from './saveStatus';

type Mode = 'studio' | 'left' | 'right' | 'page';

interface UseKeyboardShortcutsParams {
  onSave?: () => void;
  chapterActions?: ChapterActions;
  chapters?: ChapterMeta[];
  activeChapter?: ChapterMeta | null;
  isReal: boolean;
  setMode: Dispatch<SetStateAction<Mode>>;
  /** Alt+N: показать правую панель, если её сейчас нет на экране. */
  openRightPanel: () => void;
  /** Alt+L: фокус на открытую главу в списке (на телефоне — открыть список). */
  focusChapterList?: () => void;
}

export function useKeyboardShortcuts({
  onSave,
  chapterActions,
  chapters,
  activeChapter,
  isReal,
  setMode,
  openRightPanel,
  focusChapterList,
}: UseKeyboardShortcutsParams) {
  // Номер нажатия Alt+N, 0 — запроса нет. Не «да/нет»: форма могла остаться открытой, и второе нажатие ничего бы не изменило.
  const [noteRequest, setNoteRequest] = useState(0);
  const lastNoteRequest = useRef(0);

  const onSaveRef = useRef(onSave);
  useEffect(() => { onSaveRef.current = onSave; }, [onSave]);
  const chapterActionsRef = useRef(chapterActions);
  useEffect(() => { chapterActionsRef.current = chapterActions; }, [chapterActions]);
  const chaptersRef = useRef(chapters);
  useEffect(() => { chaptersRef.current = chapters; }, [chapters]);
  const activeChapterRef = useRef(activeChapter);
  useEffect(() => { activeChapterRef.current = activeChapter; }, [activeChapter]);
  const focusChapterListRef = useRef(focusChapterList);
  useEffect(() => { focusChapterListRef.current = focusChapterList; }, [focusChapterList]);
  const isRealRef = useRef(false);
  useEffect(() => { isRealRef.current = isReal; }, [isReal]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!isRealRef.current) return;

      // Открытая модалка (версия главы, настройки…) — горячие клавиши редактора под ней запрещены.
      const inModal = document.querySelector('[aria-modal="true"]') !== null;
      if (inModal) return;

      const target = e.target as HTMLElement | null;
      const isSheetTitle = Boolean(target?.classList?.contains('sheet-title'));
      const inInput = Boolean(
        target && (
          target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA'
        )
      );

      const isMac = typeof navigator !== 'undefined' && (/mac/i.test(navigator.platform) || /mac/i.test(navigator.userAgent));
      const mod = isMac ? e.metaKey : e.ctrlKey;

      if (isSaveShortcut(e)) {
        e.preventDefault();
        onSaveRef.current?.();
      } else if (mod && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.key === 'Enter') && !e.shiftKey && !e.altKey) {
        // Создание главы разрешено из редактора и из поля названия главы (sheet-title),
        // но заблокировано в остальных полях ввода.
        if (!inInput || isSheetTitle) {
          e.preventDefault();
          // Удержание: тем же нажатием сохранили заметку в панели, и фокус вернулся в текст.
          if (!e.repeat) chapterActionsRef.current?.onCreateChapter?.();
        }
      } else if (e.altKey && !mod && !e.shiftKey && (e.code === 'ArrowLeft' || e.key === 'ArrowLeft')) {
        // На macOS Option+ArrowLeft — нативная навигация по словам в тексте. Внутри contenteditable/ProseMirror не перехватываем.
        const isMacContentEditable = isMac && Boolean(
          target && (
            target.isContentEditable ||
            target.closest?.('.tiptap, .ProseMirror, [contenteditable="true"], [contenteditable=""]')
          )
        );
        if (!inInput && !isMacContentEditable) {
          e.preventDefault();
          const chs = chaptersRef.current;
          const ac = activeChapterRef.current;
          if (chs && ac) {
            const idx = chs.findIndex((c) => c.id === ac.id);
            if (idx > 0) chapterActionsRef.current?.onSelectChapter?.(chs[idx - 1].id);
          }
        }
      } else if (e.altKey && !mod && !e.shiftKey && (e.code === 'ArrowRight' || e.key === 'ArrowRight')) {
        // На macOS Option+ArrowRight — нативная навигация по словам в тексте. Внутри contenteditable/ProseMirror не перехватываем.
        const isMacContentEditable = isMac && Boolean(
          target && (
            target.isContentEditable ||
            target.closest?.('.tiptap, .ProseMirror, [contenteditable="true"], [contenteditable=""]')
          )
        );
        if (!inInput && !isMacContentEditable) {
          e.preventDefault();
          const chs = chaptersRef.current;
          const ac = activeChapterRef.current;
          if (chs && ac) {
            const idx = chs.findIndex((c) => c.id === ac.id);
            if (idx !== -1 && idx < chs.length - 1) chapterActionsRef.current?.onSelectChapter?.(chs[idx + 1].id);
          }
        }
      } else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyP') {
        // На macOS Option+P, как и Option+L, печатает знак в тексте: внутри contenteditable не перехватываем.
        const isMacContentEditable = isMac && Boolean(target?.closest?.('.tiptap, .ProseMirror, [contenteditable="true"], [contenteditable=""]'));
        if (!inInput && !isMacContentEditable) {
          e.preventDefault();
          setMode((prev) => (prev === 'page' ? 'studio' : 'page'));
        }
      } else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyL') {
        // На macOS Option+L печатает знак в тексте: внутри contenteditable не перехватываем.
        const isMacContentEditable = isMac && Boolean(target?.closest?.('.tiptap, .ProseMirror, [contenteditable="true"], [contenteditable=""]'));
        if (!inInput && !isMacContentEditable && focusChapterListRef.current) {
          e.preventDefault();
          focusChapterListRef.current();
        }
      } else if (e.altKey && !mod && !e.shiftKey && (e.code === 'KeyN' || e.key?.toLowerCase() === 'n' || e.key?.toLowerCase() === 'т')) {
        if (!inInput) {
          e.preventDefault();
          openRightPanel();
          setNoteRequest(++lastNoteRequest.current);
        }
      }
    };

    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [setMode, openRightPanel]);

  const resetNoteRequest = () => setNoteRequest(0);

  return { noteRequest, resetNoteRequest };
}
