import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SEARCH_JUMP_STATE, type SearchJump, type SearchJumpValue } from './searchJump';

/** Переход из поиска на странице редактора: принимает из `location.state` и ведёт до выполнения. */
export function useIncomingSearchJump(): { value: SearchJumpValue; missed: boolean; dismissMissed: () => void } {
  const location = useLocation();
  const navigate = useNavigate();
  const incoming = (location.state as Record<string, unknown> | null)?.[SEARCH_JUMP_STATE] as SearchJump | undefined;
  const params = new URLSearchParams(location.search);
  const shownId = params.get('draft') ?? params.get('chapter');
  const [jump, setJump] = useState<SearchJump | null>(incoming ?? null); // сразу: текст главы бывает уже под рукой
  const [missedIn, setMissedIn] = useState<string | null>(null);

  useEffect(() => {
    if (!incoming) return;
    setJump(incoming);
    setMissedIn(null);
    // Забираем из истории: перезагрузка или «назад» не должны повторять переход.
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming?.nonce]);

  // Ушли в другую главу, не дождавшись, — переход отменяется.
  useEffect(() => {
    setJump((current) => (current && current.id !== shownId ? null : current));
    setMissedIn((current) => (current !== shownId ? null : current));
  }, [shownId]);

  const done = useCallback((found: boolean) => {
    setJump(null);
    setMissedIn(found ? null : shownId);
  }, [shownId]);
  const dismissMissed = useCallback(() => setMissedIn(null), []);
  const value = useMemo(() => ({ jump, done }), [jump, done]);

  return { value, missed: missedIn !== null && missedIn === shownId, dismissMissed };
}
