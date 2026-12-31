import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getConsent, setConsent } from '../lib/analytics';

// «Принять» — включает Яндекс.Метрику (src/lib/analytics.ts); «Отклонить» — Метрика
// не загружается. Куки входа (сессия Supabase) нужны для работы и от выбора не зависят.
// Прокрутка, после которой на широком лендинге карточка в углу превращается в низкую полосу.
const COOKIE_BANNER_SCROLL_PX = 80;

export function CookieBanner() {
  const [decided, setDecided] = useState(() => getConsent() !== null);
  const [scrolled, setScrolled] = useState(() => window.scrollY > COOKIE_BANNER_SCROLL_PX);
  const ref = useRef<HTMLDivElement>(null);

  // На первом экране лендинга баннер стоит карточкой в пустой левой колонке и не закрывает
  // подпись под макетом. Дальше она закрывала бы тарифы и макеты — становится полосой.
  useEffect(() => {
    if (decided) return;
    const onScroll = () => setScrolled(window.scrollY > COOKIE_BANNER_SCROLL_PX);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [decided]);

  // Место, которое баннер занимает снизу экрана (высота + отступ от края) → --cookie-banner-space:
  // экраны на 100dvh (/demo) ужимаются на него, чтобы баннер не перекрывал редактор.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() =>
      root.style.setProperty('--cookie-banner-space', `${window.innerHeight - el.getBoundingClientRect().top}px`),
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--cookie-banner-space');
    };
  }, [decided]);

  if (decided) return null;

  function accept() {
    setConsent('accepted');
    setDecided(true);
  }

  function reject() {
    setConsent('rejected');
    setDecided(true);
  }

  return (
    <div ref={ref} role="region" aria-label="Согласие на аналитику" className={scrolled ? 'cookie-banner cookie-banner--scrolled' : 'cookie-banner'}>
      <span className="cookie-banner__text">
        Для входа нужны технические куки. С вашего согласия подключим Яндекс.Метрику; текст ваших
        книг она не видит. «Отклонить» отключит и учёт того, откуда вы пришли.{' '}
        <Link to="/privacy" className="cookie-banner__link">
          Политика&nbsp;конфиденциальности
        </Link>
      </span>
      <div className="cookie-banner__actions">
        <button onClick={reject} className="btn btn--ghost cookie-banner__btn">
          Отклонить
        </button>
        <button onClick={accept} className="btn btn--primary cookie-banner__btn">
          Принять
        </button>
      </div>
    </div>
  );
}
