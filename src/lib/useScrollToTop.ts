import { useLayoutEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * Страница, открытая по ссылке, начинается сверху: SPA сама прокрутку не сбрасывает, и переход из середины
 * лендинга показывал середину новой страницы. «Назад» и ссылки на раздел (#pricing) не трогаем.
 */
export function useScrollToTop(): void {
  const { pathname, hash } = useLocation();
  const type = useNavigationType();
  useLayoutEffect(() => {
    if (type === 'POP' || hash) return;
    window.scrollTo(0, 0);
    // Только смена страницы: параметры и якорь на той же странице место чтения не сбивают.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
}
