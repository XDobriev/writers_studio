import { useLayoutEffect, useState } from 'react';

// Высота textarea следует за текстом. Минимум задаёт rows, потолок — max-height в CSS (.input--textarea).
// Callback-ref, а не useRef: поле часто монтируется уже с текстом (открыли редактирование),
// и пересчёт должен сработать на монтировании, даже если value не поменялся.
export function useAutoResize(value: string) {
  const [el, setEl] = useState<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    if (!el) return;
    const fit = () => {
      // На время замера поле сжимается до rows. Родитель держит прежнюю высоту, иначе страница
      // становится короче и прокрутка прыгает при наборе в середине длинного текста.
      const parent = el.parentElement;
      const minHeight = parent?.style.minHeight ?? '';
      if (parent) parent.style.minHeight = `${parent.offsetHeight}px`;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
      if (parent) parent.style.minHeight = minHeight;
    };
    fit();
    // Повернули телефон или сузили окно: строк стало больше, а текст прежний.
    if (typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, value]);

  return setEl;
}
