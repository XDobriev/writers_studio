import { useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Icon } from '../Icon';
import type { DemoSection } from '../../lib/demoLinks';

const DEMO_OPEN = ['Манускрипт', 'Персонажи', 'Хронология', 'Энциклопедия', 'Структура', 'Карта мира'];

interface SidebarNavProps {
  bookId: string;
  /** Только в демо, где адрес страницы один на все разделы: открытые разделы стоят первыми, остальные — под подписью и с замком. */
  demoSection?: DemoSection;
}

export function SidebarNav({ bookId, demoSection }: SidebarNavProps) {
  const { pathname } = useLocation();
  const onCorkboard = pathname.replace(/\/$/, '') === `/books/${bookId}/corkboard`;
  const navItems = useMemo<Array<[Parameters<typeof Icon>[0]['name'], string, string | null]>>(() => [
    ['layout',   'Дэшборд',   bookId ? `/books/${bookId}` : null],
    ['book',   'Манускрипт', bookId ? `/books/${bookId}/editor` : null],
    ['char',   'Персонажи',  bookId ? `/books/${bookId}/characters` : null],
    ['clock',  'Хронология', bookId ? `/books/${bookId}/timeline` : null],
    ['encyclopedia', 'Энциклопедия', bookId ? `/books/${bookId}/encyclopedia` : null],
    ['note',   'Заметки',    bookId ? `/books/${bookId}/notes` : null],
    ['tree',   'Структура',  bookId ? `/books/${bookId}/outline` : null],
    ['map',    'Карта мира', bookId ? `/books/${bookId}/map` : null],
  ], [bookId]);

  function isNavActive(href: string | null): boolean {
    if (!href) return false;
    if (demoSection) return href === `/books/${bookId}/${demoSection === 'structure' ? 'outline' : demoSection}`;
    if (onCorkboard && href === `/books/${bookId}/outline`) return true;
    if (href === `/books/${bookId}`) return pathname === href;
    return pathname.startsWith(href);
  }

  const renderItem = ([icn, label, href]: (typeof navItems)[number], locked = false) => {
    const on = isNavActive(href);
    const cls = 'sb-item' + (on ? ' sb-item--on' : '');
    const style = on ? { background: 'var(--surface)' } : {};
    const inner = (
      <>
        <span style={{ display: 'flex', justifyContent: 'center', color: on ? 'var(--ink)' : 'var(--ink-3)' }}>
          <Icon name={icn} size={15} />
        </span>
        <span className="sb-item-title" style={{ color: on ? 'var(--ink)' : locked ? 'var(--ink-3)' : 'var(--ink-2)' }}>{label}</span>
        {locked && <span className="sb-item-lock"><Icon name="lock" size={12} /></span>}
      </>
    );
    if (!href) {
      return (
        <span key={label} className={cls} style={{ ...style, opacity: 0.5, cursor: 'default' }}>
          {inner}
        </span>
      );
    }
    return (
      <Link key={label} to={href} className={cls} style={style} aria-current={on ? (onCorkboard ? 'location' : 'page') : undefined} aria-haspopup={locked ? 'dialog' : undefined}>
        {inner}
      </Link>
    );
  };

  return (
    <nav aria-label="Разделы книги" style={{ padding: '10px 8px 4px', display: 'flex', flexDirection: 'column', gap: 1 }}>
      {demoSection ? (
        <>
          {navItems.filter(([, label]) => DEMO_OPEN.includes(label)).map((item) => renderItem(item))}
          <div role="group" aria-labelledby="demo-closed-sections" className="sb-demo-closed">
            <div id="demo-closed-sections" className="sb-section-title">В своей книге</div>
            {navItems.filter(([, label]) => !DEMO_OPEN.includes(label)).map((item) => renderItem(item, true))}
          </div>
        </>
      ) : navItems.map((item) => renderItem(item))}
    </nav>
  );
}
