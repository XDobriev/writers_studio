import { useState, useEffect } from 'react';

const BREAKPOINTS = {
  NARROW: 480,
  MOBILE: 768,
  TABLET: 1024,
  // Не из общей шкалы (design.md, §10): две боковые колонки редактора 260 + 320 px, лист 680 px
  // и поля обёртки 32 × 2 px дают 1324 px. Уже этого правая панель «Студии» выезжает по кнопке
  // (useEditorLayout), чтобы лист не сжимался на границе переключения (B-27).
  WIDE: 1324,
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
  return { isMobile, isTablet, isNarrow, isWide };
}
