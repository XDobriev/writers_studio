import { useState, useEffect } from 'react';

const BREAKPOINTS = {
  NARROW: 480,
  MOBILE: 768,
  TABLET: 1024,
  // Не из общей шкалы (design.md, §10): компромисс для редактора (B-27). Полному листу 680 px
  // рядом с колонками 260 + 320 px нужно 1340 px, но на 1280 px (Full HD при масштабе 150 %)
  // панель важнее 60 px листа. Уже 1280 px правая панель «Студии» выезжает по кнопке (useEditorLayout).
  WIDE: 1280,
} as const;

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const handler = (e: MediaQueryListEvent) => setMatches(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [query]);
  return matches;
}

export function useResponsive() {
  const isMobile = useMediaQuery(`(max-width: ${BREAKPOINTS.MOBILE - 1}px)`);
  const isTablet = useMediaQuery(`(max-width: ${BREAKPOINTS.TABLET - 1}px)`);
  const isNarrow = useMediaQuery(`(max-width: ${BREAKPOINTS.NARROW - 1}px)`);
  const isWide = useMediaQuery(`(min-width: ${BREAKPOINTS.WIDE}px)`);
  // Основной указатель — палец: планшет шире MOBILE, но мыши и Esc у него нет.
  const isTouch = useMediaQuery('(pointer: coarse)');
  return { isMobile, isTablet, isNarrow, isWide, isTouch };
}
