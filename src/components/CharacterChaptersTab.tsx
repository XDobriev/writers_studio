import type { CSSProperties } from 'react';
import { useChapterCharacters } from '../lib/queries';
import { characterInk, getCharacterColor } from '../lib/pov';
import { NOT_LOADED_OFFLINE } from '../lib/useOnlineStatus';

export function CharacterChaptersTab({ characterId, characterIndex, onNavigate }: {
  characterId: string;
  characterIndex: number;
  onNavigate: (chapterId: string) => void;
}) {
  const { data: rows, isPending, isFetching, fetchStatus } = useChapterCharacters(characterId);

  if (!rows && fetchStatus === 'paused') {
    return <div style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)' }}>{NOT_LOADED_OFFLINE}</div>;
  }

  // isPending, а не isLoading: пока кэш читается с устройства, запрос не идёт, но и данных нет.
  // Пустой ответ из кэша перепроверяется — до нового ответа «не упомянут» не пишем.
  if (!rows?.length && (isPending || isFetching)) {
    return <div style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)' }}>Загрузка…</div>;
  }

  if (!rows) {
    return <div style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)' }}>Не удалось загрузить список глав.</div>;
  }

  if (rows.length === 0) {
    return (
      <div style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', padding: '16px 0' }}>
        Персонаж ещё не упомянут ни в одной главе
      </div>
    );
  }

  const povRows = rows.filter((r) => r.is_pov);
  const presentRows = rows.filter((r) => !r.is_pov);
  const color = getCharacterColor(characterIndex);

  const povStyle: CSSProperties = {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    padding: '8px 12px',
    background: `color-mix(in oklch, ${color} 14%, transparent)`,
    border: `1px solid color-mix(in oklch, ${color} 28%, transparent)`,
    borderRadius: 'var(--r-2)', cursor: 'pointer', textAlign: 'left',
    font: '400 var(--fs-ui) var(--font-ui)', color: characterInk(color), transition: 'opacity 0.15s',
  };
  const titleStyle: CSSProperties = {
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0,
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {povRows.length > 0 && (
        <div>
          <div style={{
            font: '500 var(--fs-tiny) var(--font-mono)', color: characterInk(color),
            letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 6,
          }}>
            POV
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {povRows.map((cc) => (
              <button key={cc.id} type="button" className="chapter-row" onClick={() => onNavigate(cc.chapter_id)} style={povStyle}>
                <span style={titleStyle}>{cc.chapters?.title || 'Без названия'}</span>
                {cc.auto_detected && (
                  <span style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)', flexShrink: 0 }}>(авто)</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {presentRows.length > 0 && (
        <div>
          <div style={{
            font: '500 var(--fs-tiny) var(--font-mono)', color: 'var(--ink-4)',
            letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: 6,
          }}>
            Присутствует
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {presentRows.map((cc) => (
              <button
                key={cc.id} type="button"
                onClick={() => onNavigate(cc.chapter_id)}
                className="chapter-row"
              >
                <span style={titleStyle}>{cc.chapters?.title || 'Без названия'}</span>
                {cc.auto_detected && (
                  <span style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-3)', flexShrink: 0 }}>(авто)</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
