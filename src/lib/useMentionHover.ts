import { useCallback, useEffect, useRef, useState } from 'react';
import { HOVER_DELAY_MS } from './useCharacterHover';

export interface MentionHoverState<T> {
  item: T;
  x: number;
  y: number;
}

/**
 * Карточка по наведению на подсвеченное слово в тексте (то же поведение, что у карточки героя).
 * `attribute` — атрибут метки с id: места карты и статьи энциклопедии подсвечиваются разными.
 */
export function useMentionHover<T extends { id: string }>(editorEl: HTMLElement | null, items: T[], attribute: string) {
  const [shown, setShown] = useState<MentionHoverState<T> | null>(null);
  const moveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardActive = useRef(false);
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);

  const dismiss = useCallback(() => setShown(null), []);

  useEffect(() => {
    if (!editorEl) return;
    const handleMove = (e: MouseEvent) => {
      if (cardActive.current) return;
      if (dismissTimer.current) { clearTimeout(dismissTimer.current); dismissTimer.current = null; }
      if (moveTimer.current) clearTimeout(moveTimer.current);
      const { clientX: x, clientY: y } = e;
      moveTimer.current = setTimeout(() => {
        const mention = document.elementFromPoint(x, y)?.closest<HTMLElement>(`[${attribute}]`);
        const item = mention && editorEl.contains(mention)
          ? itemsRef.current.find((l) => l.id === mention.getAttribute(attribute))
          : undefined;
        setShown(item ? { item, x, y } : null);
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
  }, [editorEl, dismiss, attribute]);

  const onCardEnter = useCallback(() => {
    cardActive.current = true;
    if (dismissTimer.current) { clearTimeout(dismissTimer.current); dismissTimer.current = null; }
  }, []);
  const onCardLeave = useCallback(() => { cardActive.current = false; dismiss(); }, [dismiss]);

  return { shown, onCardEnter, onCardLeave };
}

// Внешняя ширина карточки: 256 контента + отступы и рамка.
const CARD_W = 286;

/** Рядом со словом, а на узком экране под ним — в пределах окна. */
export function mentionCardPosition(x: number, y: number): { left: number; top: number } {
  const top = Math.max(8, y - 56);
  if (x + 14 + CARD_W <= window.innerWidth - 8) return { left: x + 14, top };
  if (x - 14 - CARD_W >= 8) return { left: x - 14 - CARD_W, top };
  return { left: Math.max(8, window.innerWidth - CARD_W - 8), top: y + 20 };
}
