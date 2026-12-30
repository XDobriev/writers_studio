// Разделы демо на телефоне: бокового меню там не видно, и без этой полосы посетитель видел один текст.
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { writeDemoTarget, type DemoSection } from '../lib/demoLinks';
import { Icon, type IconName } from './Icon';

const SECTIONS: ReadonlyArray<readonly [DemoSection, IconName, string]> = [
  ['editor', 'book', 'Текст'],
  ['characters', 'char', 'Герои'],
  ['map', 'map', 'Карта'],
  ['timeline', 'clock', 'Хронология'],
  ['encyclopedia', 'encyclopedia', 'Энциклопедия'],
  ['structure', 'tree', 'Структура'],
];

export function DemoNav({ active, lastChapterId }: { active: DemoSection; lastChapterId?: string }) {
  const [params] = useSearchParams();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = ref.current;
    const on = nav?.querySelector<HTMLElement>('[aria-current]');
    if (!nav || !on) return;
    // Раздел виден с начала строки — не сдвигать: иначе срезается «Текст», путь назад к рукописи.
    const fits = on.offsetLeft + on.offsetWidth <= nav.clientWidth;
    nav.scrollLeft = fits ? 0 : on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  }, [active]);
  return (
    <nav ref={ref} className="demo-nav" aria-label="Разделы демо">
      {SECTIONS.map(([view, icon, label]) => (
        <Link
          key={view}
          className="demo-nav__item"
          aria-current={view === active ? 'page' : undefined}
          to={{ search: writeDemoTarget(params, view === 'editor' ? { view, chapterId: lastChapterId } : { view }).toString() }}
        >
          <Icon name={icon} size={14} /> {label}
        </Link>
      ))}
    </nav>
  );
}
