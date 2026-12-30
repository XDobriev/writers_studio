import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

// Курсор в тексте только что созданной главы. Сам перевод фокуса — в EditorHybrid (`textFocusFor`, B-52),
// здесь — когда он уместен и как доска и структура передают новую главу редактору.

/** Поле `location.state` с id новой главы (не в URL: залипнет). */
export const NEW_CHAPTER_STATE = 'newChapter';

/** Палец вместо мыши: фокус открыл бы клавиатуру, а она закрывает пол-экрана. */
export const isTouchScreen = () => window.matchMedia?.('(pointer: coarse)').matches ?? false;

/** Автор занят другим: открыто окно или курсор в поле, куда он перешёл после `from`. */
export function isAuthorElsewhere(from: Element | null = null): boolean {
  const active = document.activeElement;
  if (active?.closest('[role="dialog"]')) return true;
  return active !== from && Boolean(active?.matches('input, textarea, select'));
}

/** Глава, созданная на доске или в структуре: редактор открыли ради неё. */
export function useIncomingNewChapter(): string | null {
  const location = useLocation();
  const navigate = useNavigate();
  const incoming = (location.state as Record<string, unknown> | null)?.[NEW_CHAPTER_STATE] as string | undefined;
  const [chapterId] = useState(() => (incoming && !isTouchScreen() ? incoming : null));

  useEffect(() => {
    // Забираем из истории: перезагрузка или «назад» не должны ставить курсор снова.
    if (incoming) navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  return chapterId;
}
