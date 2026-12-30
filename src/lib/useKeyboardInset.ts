import { useLayoutEffect, type RefObject } from 'react';

// Экранная клавиатура не меняет ни размер страницы, ни dvh: окно, занимавшее весь экран,
// уходило под неё нижней частью вместе с кнопками. Сколько закрыто, знает только visualViewport.

/** Меньше — это панели браузера, а не клавиатура. */
const MIN_KEYBOARD_PX = 120;

const FIELD = 'input, textarea, select, [contenteditable="true"]';

/**
 * Пока открыта клавиатура, пишет на элемент `--kb-top` и `--kb-bottom` (сколько его закрыто
 * сверху и снизу) и атрибут `data-keyboard`; остальное — в `.dialog-scrim`.
 */
export function useKeyboardInset(active: boolean, ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;

    const update = () => {
      const el = ref.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const top = Math.max(0, viewport.offsetTop - box.top);
      const bottom = Math.max(0, box.bottom - viewport.offsetTop - viewport.height);
      // Страницу увеличили пальцами: видна её часть, но клавиатура ни при чём.
      const open = viewport.scale < 1.05 && top + bottom > MIN_KEYBOARD_PX;
      el.style.setProperty('--kb-top', open ? `${top}px` : '0px');
      el.style.setProperty('--kb-bottom', open ? `${bottom}px` : '0px');
      el.toggleAttribute('data-keyboard', open);
    };
    const onResize = () => {
      update();
      const el = ref.current;
      const field = document.activeElement;
      if (el?.hasAttribute('data-keyboard') && el.contains(field) && field?.matches(FIELD)) {
        field.scrollIntoView({ block: 'nearest' });
      }
    };

    update();
    viewport.addEventListener('resize', onResize);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', onResize);
      viewport.removeEventListener('scroll', update);
    };
  }, [active, ref]);
}

/**
 * С клавиатурой телефон сдвигает страницу вверх к курсору, и верхние плашки уходят за край. Пока это так,
 * элемент стоит у верхнего края видимой части экрана. Место в потоке не меняется: лист под ним не прыгает.
 */
export function usePinnedToScreen(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const pinned = ref.current;
    if (!viewport) return;
    let shift = 0;
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const ownTop = el.getBoundingClientRect().top - shift;
      // Страницу увеличили пальцами: автор сам выбрал, на что смотрит.
      shift = viewport.scale < 1.05 ? Math.max(0, viewport.offsetTop - ownTop) : 0;
      el.style.transform = shift ? `translateY(${shift}px)` : '';
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      if (pinned) pinned.style.transform = ''; // иначе следующий запуск примет сдвинутое место за своё
    };
  }, [ref]);
}
