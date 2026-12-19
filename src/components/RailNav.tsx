import { useState, useEffect, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './Icon';
import { LogoMark } from './LogoMark';
import { SettingsModal } from './SettingsModal';
import { useUserDisplay } from '../lib/useUserDisplay';
import { openBookSearch } from '../lib/bookSearchStore';
import { bookSearchTitle } from '../lib/shortcuts';

type RailKey = 'editor' | 'characters' | 'map' | 'timeline' | 'notes' | 'dashboard' | 'outline';

interface RailNavProps {
  active?: RailKey;
  bookId?: string;
  style?: CSSProperties;
  search?: boolean;
}

export function RailNav({ active = 'editor', bookId, style, search = true }: RailNavProps) {
  const { displayName, initials, avatarUrl } = useUserDisplay();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const items: Array<[RailKey, Parameters<typeof Icon>[0]['name'], string, string]> = [
    ['dashboard',  'layout', 'Дэшборд',   ''],
    ['editor',     'book',   'Манускрипт', 'editor'],
    ['characters', 'char',   'Персонажи',  'characters'],
    ['timeline',   'clock',  'Хронология', 'timeline'],
    ['notes',      'note',   'Заметки',    'notes'],
    ['outline',    'tree',   'Структура',  'outline'],
    ['map',        'map',    'Карта мира', 'map'],
  ];

  const href = (segment: string) =>
    bookId ? `/books/${bookId}${segment ? `/${segment}` : ''}` : '#';

  return (
    <aside style={{
      position: 'absolute', left: 0, top: 0, bottom: 0, width: 56,
      background: 'var(--bg-deep)', borderRight: '1px solid var(--border-soft)',
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      padding: '14px 0', gap: 6, zIndex: 4, ...style,
    }}>
      <Link to="/books" title="Библиотека" aria-label="Библиотека" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, marginBottom: 8, opacity: 0.75 }}>
        <LogoMark size={28} />
      </Link>
      {search && bookId && (
        <button type="button" className="tb-btn" title={bookSearchTitle()} aria-label="Поиск по книге" style={{ width: 36, height: 36, borderRadius: 'var(--r-2)' }} onClick={openBookSearch}>
          <Icon name="search" size={17} />
        </button>
      )}
      {items.map(([k, icn, label, segment]) => (
        <Link
          key={k}
          to={href(segment)}
          title={label}
          aria-label={label}
          aria-current={k === active ? 'page' : undefined}
          className={'tb-btn' + (k === active ? ' tb-btn--on' : '')}
          style={{ width: 36, height: 36, borderRadius: 'var(--r-2)' }}
        >
          <Icon name={icn} size={17} />
        </Link>
      ))}
      <div style={{ flex: 1 }} />
      <button className="tb-btn" title="Настройки" aria-label="Настройки" style={{ width: 36, height: 36, borderRadius: 'var(--r-2)' }} onClick={() => setSettingsOpen(true)}><Icon name="settings" size={17} /></button>
      <Link to="/profile" title="Профиль" aria-label="Профиль" className="sb-avatar" style={{ width: 32, height: 32, fontSize: 'var(--fs-meta)', textDecoration: 'none' }}>
        {avatarUrl && !imgError ? (
          <img
            src={avatarUrl}
            alt={displayName || 'Аватар'}
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            onError={() => setImgError(true)}
          />
        ) : (
          initials
        )}
      </Link>
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </aside>
  );
}
