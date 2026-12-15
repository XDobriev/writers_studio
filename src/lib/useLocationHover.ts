import { useCallback, useEffect, useRef, useState } from 'react';
import type { Location } from './locations';
import { HOVER_DELAY_MS } from './useCharacterHover';

export interface LocationHoverState {
  location: Location;
  x: number;
  y: number;
}

/** Карточка места по наведению на подсвеченное название в тексте (то же поведение, что у карточки героя). */
export function useLocationHover(editorEl: HTMLElement | null, locations: Location[]) {
  const [shown, setShown] = useState<LocationHoverState | null>(null);
  const moveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardActive = useRef(false);
  const locationsRef = useRef(locations);
  useEffect(() => { locationsRef.current = locations; }, [locations]);

  const dismiss = useCallback(() => setShown(null), []);

  useEffect(() => {
    if (!editorEl) return;
    const handleMove = (e: MouseEvent) => {
      if (cardActive.current) return;
      if (dismissTimer.current) { clearTimeout(dismissTimer.current); dismissTimer.current = null; }
      if (moveTimer.current) clearTimeout(moveTimer.current);
      const { clientX: x, clientY: y } = e;
      moveTimer.current = setTimeout(() => {
        const mention = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-loc-id]');
        const location = mention && editorEl.contains(mention)
          ? locationsRef.current.find((l) => l.id === mention.getAttribute('data-loc-id'))
          : undefined;
        setShown(location ? { location, x, y } : null);
      }, HOVER_DELAY_MS);
    };
    const handleLeave = () => {
      if (cardActive.current) return;
      if (moveTimer.current) { clearTimeout(moveTimer.current); moveTimer.current = null; }
      dismissTimer.current = setTimeout(dismiss, 300);
    };
    editorEl.addEventListener('mousemove', handleMove);
    editorEl.addEventListener('mouseleave', handleLeave);
    return () => {
      editorEl.removeEventListener('mousemove', handleMove);
      editorEl.removeEventListener('mouseleave', handleLeave);
      if (moveTimer.current) clearTimeout(moveTimer.current);
      if (dismissTimer.current) clearTimeout(dismissTimer.current);
    };
  }, [editorEl, dismiss]);

  const onCardEnter = useCallback(() => {
    cardActive.current = true;
    if (dismissTimer.current) { clearTimeout(dismissTimer.current); dismissTimer.current = null; }
  }, []);
  const onCardLeave = useCallback(() => { cardActive.current = false; dismiss(); }, [dismiss]);

  return { shown, onCardEnter, onCardLeave };
}
