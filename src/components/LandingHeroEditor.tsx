/**
 * Окно редактора на первом экране: снимок из /demo и живая карточка героя поверх него.
 * Координаты обоих кадров уходят в CSS-переменные, нужный выбирает только @media:
 * пререндер снят на широком экране, а телефон показывает его до загрузки JavaScript.
 */
import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { CharacterCard } from './CharacterCard';
import { HERO_CAPTURE, type HeroShot } from '../data/heroCapture';
import { SAMPLE_CHARACTERS } from '../data/sampleCharacters';
import { HOVER_DELAY_MS } from '../lib/useCharacterHover';

const HERO = { ...SAMPLE_CHARACTERS[0], avatar_url: null };

/** Положения в процентах кадра: картинка и всё поверх неё масштабируются вместе. */
function frameVars({ width, height, name, card }: HeroShot, suffix: 'd' | 'p'): Record<string, string> {
  const x = (value: number) => `${(value / width) * 100}%`;
  const y = (value: number) => `${(value / height) * 100}%`;
  return {
    [`--ratio-${suffix}`]: `${width} / ${height}`,
    [`--name-x-${suffix}`]: x(name.x),
    [`--name-y-${suffix}`]: y(name.y),
    [`--name-w-${suffix}`]: x(name.w),
    [`--name-h-${suffix}`]: y(name.h),
    [`--card-x-${suffix}`]: x(card.x),
    [`--card-y-${suffix}`]: y(card.y),
    [`--cursor-x-${suffix}`]: x(name.x + name.w * 0.96),
    [`--cursor-y-${suffix}`]: y(name.y + name.h * 0.6),
  };
}

const FRAME_STYLE = {
  ...frameVars(HERO_CAPTURE.desktop, 'd'),
  ...frameVars(HERO_CAPTURE.phone, 'p'),
} as CSSProperties;

export function LandingHeroEditor() {
  const navigate = useNavigate();
  const cardId = useId();
  // Сначала открыта: так она есть в пререндере и видна без JavaScript.
  const [open, setOpen] = useState(true);
  const [mouseInside, setMouseInside] = useState(false);
  const closedOnce = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pressedWith = useRef<string | null>(null);
  const nameRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Сборка кладёт телефонный снимок прямо в пререндер (scripts/inline-hero.mjs, G-16). Берём ту же
  // строку: по обычному адресу браузер качал бы картинку заново, и после подмены окно мигнуло бы пустым.
  const [phoneSrc] = useState(() =>
    document.querySelector('#prerender .lnd-hero-frame source[srcset^="data:"]')?.getAttribute('srcset')
      ?? HERO_CAPTURE.phone.src);

  useEffect(() => () => clearTimeout(timer.current), []);

  const show = (value: boolean) => {
    clearTimeout(timer.current);
    if (!value) closedOnce.current = true;
    setOpen(value);
  };

  // Мышь ведёт себя как в редакторе: решение принимается после задержки, когда курсор остановился.
  const handleMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    setMouseInside(true);
    clearTimeout(timer.current);
    const target = e.target as Node;
    if (cardRef.current?.contains(target)) return;
    const onName = !!nameRef.current?.contains(target);
    timer.current = setTimeout(() => show(onName), HOVER_DELAY_MS);
  };

  const handleLeave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    setMouseInside(false);
    show(true);
  };

  return (
    <figure className="lnd-hero-window">
      <div
        className="lnd-hero-frame"
        data-theme="dark"
        style={FRAME_STYLE}
        onPointerMove={handleMove}
        onPointerLeave={handleLeave}
        onPointerDown={(e) => { pressedWith.current = e.pointerType; }}
        onClick={(e) => {
          const target = e.target as Node;
          const byTouch = pressedWith.current !== null && pressedWith.current !== 'mouse';
          pressedWith.current = null;
          if (nameRef.current?.contains(target)) show(true);
          else if (byTouch && !cardRef.current?.contains(target)) show(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !open) return;
          if (cardRef.current?.contains(document.activeElement)) nameRef.current?.focus();
          show(false);
        }}
      >
        <picture>
          <source
            media="(max-width: 639px)"
            srcSet={phoneSrc}
            width={HERO_CAPTURE.phone.width}
            height={HERO_CAPTURE.phone.height}
          />
          <img
            className="lnd-hero-shot"
            src={HERO_CAPTURE.desktop.src}
            width={HERO_CAPTURE.desktop.width}
            height={HERO_CAPTURE.desktop.height}
            alt="Редактор Авторской студии: текст главы, имя героя подчёркнуто"
            decoding="async"
            // React 18.2 не знает свойства fetchPriority.
            {...{ fetchpriority: 'high' }}
          />
        </picture>
        <button
          ref={nameRef}
          type="button"
          className="lnd-hero-name"
          aria-label={`${HERO.name} — карточка героя`}
          aria-expanded={open}
          aria-controls={open ? cardId : undefined}
        />
        {open && (
          <div ref={cardRef} id={cardId} className="lnd-hero-card">
            <CharacterCard
              character={HERO}
              onOpen={() => navigate('/demo?view=characters')}
              style={closedOnce.current ? { animation: 'toast-in 0.15s var(--ease-out-quint) both' } : undefined}
            />
          </div>
        )}
        {open && !mouseInside && (
          <svg className="lnd-hero-cursor" width="20" height="28" viewBox="0 0 20 28" aria-hidden="true">
            <path d="M2 2v20l5-5 3.5 8 4-1.8-3.5-7.7h7z" fill="var(--ink)" stroke="var(--bg-void)" strokeWidth="1.5" />
          </svg>
        )}
      </div>
      <figcaption className="lnd-hero-caption">
        Персонажи связаны с текстом&nbsp;—{' '}
        <span className="lnd-hero-by-hover">наведите</span>
        <span className="lnd-hero-by-tap">нажмите</span>
        {' '}на имя, чтобы открыть карточку.
      </figcaption>
    </figure>
  );
}
