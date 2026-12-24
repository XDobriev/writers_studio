import { useLayoutEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/** Где читали каждую запись истории этой вкладки. После перезагрузки место возвращает сам браузер. */
const places = new Map<string, number>();
export const savedPlace = (key: string): number | undefined => places.get(key);

/**
 * Страница, открытая по ссылке, начинается сверху, а «назад» и «вперёд» возвращают туда, где её читали.
 * Браузеру это не доверить: он прокручивает раньше, чем React сменил страницу, по высоте прежней.
 * Мгновенно: в CSS включена плавная прокрутка, и тысячи пикселей листались бы на глазах.
 */
export function useScrollToTop(): void {
  const location = useLocation();
  const { pathname, hash, key } = location;
  const type = useNavigationType();

  useLayoutEffect(() => {
    const top = type === 'POP' ? places.get(key) : hash ? undefined : 0;
    if (top !== undefined) window.scrollTo({ top, behavior: 'instant' });
    // Только смена страницы: параметры и якорь на той же странице место чтения не сбивают.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.scrollBehavior = '';
    const save = () => { places.set(key, window.scrollY); };
    const stop = () => window.removeEventListener('scroll', save);
    // «Назад» на другую страницу: браузер двигает ещё прежнюю, и это уже не место чтения. Плавную прокрутку
    // выключаем, иначе она не успевает закончиться и сбивает место, которое вернул эффект выше.
    const leave = () => {
      stop();
      if (window.location.pathname === pathname) return;
      root.style.scrollBehavior = 'auto';
      void getComputedStyle(root).scrollBehavior; // без пересчёта Firefox прокрутит ещё плавно
    };
    window.addEventListener('scroll', save, { passive: true });
    window.addEventListener('popstate', leave);
    return () => { stop(); window.removeEventListener('popstate', leave); };
  }, [location, pathname, key]);
}
