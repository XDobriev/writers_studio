// Режим чтения карточки героя с отношениями и карты мира в /demo (G-21).
import {
  initialsFromName,
  ROLE_COLOR,
  ROLE_LABELS,
  ROLE_PORTRAIT_BG,
  type Character,
} from '../lib/characters';
import type { CharacterRelationship, RelationshipEvent } from '../lib/relationships';
import type { DemoTarget } from '../lib/demoLinks';
import type { Location } from '../lib/locations';
import type { LocationConnection } from '../lib/connections';
import type { ChapterMeta } from '../lib/chapters';
import type { ChapterRef } from '../lib/locationMentions';
import { displayQuote } from '../lib/displayQuote';
import { plural } from '../lib/i18n';
import { onTablistKeyDown } from '../lib/tablistKeys';
import { CharacterRelationsBlock } from './CharacterRelationsBlock';
import { OwnBookHint } from './OwnBookLinks';
import { WorldMap } from './WorldMap';

const noop = () => {};
const noopAsync = async () => undefined;
const refuse = async () => false;

interface DemoCharactersViewProps {
  characters: Character[];
  relationships: CharacterRelationship[];
  events: RelationshipEvent[];
  chapters: ChapterMeta[];
  chaptersByCharacter: Map<string, ChapterMeta[]>;
  target: DemoTarget;
  onOpen: (target: DemoTarget, replace?: boolean) => void;
  /** Нажали на самого героя, а не на вкладку или момент его истории. */
  onCharacterPress: (charId: string) => void;
  onOpenChapter: (chapterId: string) => void;
}

export function DemoCharactersView({
  characters, relationships, events, chapters, chaptersByCharacter, target, onOpen, onCharacterPress, onOpenChapter,
}: DemoCharactersViewProps) {
  const active = characters.find((c) => c.id === target.charId) ?? characters[0];
  const activeTab = target.tab ?? 'info';
  const relationsCount = relationships.filter((r) => r.char_a_id === active.id || r.char_b_id === active.id).length;
  const mentionedChapters = chaptersByCharacter.get(active.id) ?? [];
  // Момент истории остаётся прежним, а открытая история относится к паре, поэтому у другого героя закрыта.
  const onSelectChar = (charId: string) => {
    onCharacterPress(charId);
    onOpen({ view: 'characters', charId, tab: activeTab, at: target.at });
  };
  const onSelectTab = (tab: 'info' | 'relationships') => onOpen({ view: 'characters', charId: active.id, tab, at: target.at });

  return (
    <main style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: 'var(--bg)' }}>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '20px 20px 40px' }}>
        <div className="demo-char" style={{ maxWidth: 880, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Переключатель героев демо */}
          <div role="navigation" aria-label="Персонажи демо-книги" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {characters.map((c) => {
              const isSelected = c.id === active.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectChar(c.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '7px 12px',
                    borderRadius: 8,
                    border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border-soft)'}`,
                    background: isSelected ? 'var(--surface)' : 'transparent',
                    color: isSelected ? 'var(--ink)' : 'var(--ink-2)',
                    cursor: 'pointer',
                    font: '500 13px var(--font-ui)',
                  }}
                >
                  <span
                    aria-hidden="true"
                    data-theme="dark" // кружок тёмный в обеих темах
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: '50%',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      font: '600 10px var(--font-ui)',
                      background: ROLE_PORTRAIT_BG[c.role],
                      color: ROLE_COLOR[c.role],
                    }}
                  >
                    {initialsFromName(c.name)}
                  </span>
                  <span>{c.name}</span>
                </button>
              );
            })}
          </div>

          {/* Шапка карточки героя */}
          <section
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border-soft)',
              borderRadius: 12,
              padding: '20px 22px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              <div
                aria-hidden="true"
                data-theme="dark"
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  font: '600 19px var(--font-serif)',
                  background: ROLE_PORTRAIT_BG[active.role],
                  color: ROLE_COLOR[active.role],
                  flexShrink: 0,
                }}
              >
                {initialsFromName(active.name)}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h1 style={{ margin: 0, font: '600 24px/1.2 var(--font-serif)', color: 'var(--ink)' }}>
                  {active.name}
                </h1>
                <div style={{ marginTop: 4, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', font: '400 12.5px var(--font-ui)', color: 'var(--ink-3)' }}>
                  <span style={{ color: ROLE_COLOR[active.role], fontWeight: 500 }}>
                    {ROLE_LABELS[active.role]}
                  </span>
                  {active.age != null && (
                    <span>· {active.age} {plural(active.age, 'год', 'года', 'лет')}</span>
                  )}
                </div>
              </div>
            </div>
            {active.quote && (
              <blockquote
                style={{
                  margin: 0,
                  padding: '8px 14px',
                  borderLeft: '2px solid var(--accent)',
                  font: 'italic 15px/1.55 var(--font-serif)',
                  color: 'var(--ink-2)',
                }}
              >
                {displayQuote(active.quote)}
              </blockquote>
            )}

            {/* Вкладки: Профиль / Отношения */}
            <div
              role="tablist"
              aria-label="Разделы карточки персонажа"
              onKeyDown={onTablistKeyDown}
              style={{ display: 'flex', gap: 6, borderTop: '1px solid var(--border-soft)', paddingTop: 12 }}
            >
              <button
                type="button"
                role="tab"
                id="demo-char-tab-info"
                aria-selected={activeTab === 'info'}
                aria-controls="demo-char-panel-info"
                tabIndex={activeTab === 'info' ? 0 : -1}
                className={`btn btn--sm${activeTab === 'info' ? ' btn--primary' : ''}`}
                onClick={() => onSelectTab('info')}
              >
                Профиль
              </button>
              <button
                type="button"
                role="tab"
                id="demo-char-tab-relationships"
                aria-selected={activeTab === 'relationships'}
                aria-controls="demo-char-panel-relationships"
                tabIndex={activeTab === 'relationships' ? 0 : -1}
                className={`btn btn--sm${activeTab === 'relationships' ? ' btn--primary' : ''}`}
                onClick={() => onSelectTab('relationships')}
              >
                Отношения ({relationsCount})
              </button>
            </div>
          </section>

          {activeTab === 'info' ? (
            <div
              id="demo-char-panel-info"
              role="tabpanel"
              aria-labelledby="demo-char-tab-info"
              style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}
            >
              {active.backstory && (
                <article style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 10, padding: '14px 16px' }}>
                  <h2 style={{ margin: '0 0 8px', font: '500 12px var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ink-4)' }}>
                    Предыстория
                  </h2>
                  <p style={{ margin: 0, font: '400 14.5px/1.6 var(--font-serif)', color: 'var(--ink)' }}>{active.backstory}</p>
                </article>
              )}
              {active.appearance && (
                <article style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 10, padding: '14px 16px' }}>
                  <h2 style={{ margin: '0 0 8px', font: '500 12px var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ink-4)' }}>
                    Внешность
                  </h2>
                  <p style={{ margin: 0, font: '400 14.5px/1.6 var(--font-serif)', color: 'var(--ink)' }}>{active.appearance}</p>
                </article>
              )}
              {active.personality && (
                <article style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 10, padding: '14px 16px' }}>
                  <h2 style={{ margin: '0 0 8px', font: '500 12px var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ink-4)' }}>
                    Характер
                  </h2>
                  <p style={{ margin: 0, font: '400 14.5px/1.6 var(--font-serif)', color: 'var(--ink)' }}>{active.personality}</p>
                </article>
              )}
              <article style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 10, padding: '14px 16px' }}>
                <h2 style={{ margin: '0 0 8px', font: '500 12px var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--ink-4)' }}>
                  Упоминания в главах
                </h2>
                {mentionedChapters.length === 0 ? (
                  <p style={{ margin: 0, font: '400 13px var(--font-ui)', color: 'var(--ink-4)' }}>В тексте демо-глав пока не упоминается.</p>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {mentionedChapters.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        className="btn btn--sm"
                        onClick={() => onOpenChapter(ch.id)}
                      >
                        {ch.title}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            </div>
          ) : (
            <div
              id="demo-char-panel-relationships"
              role="tabpanel"
              aria-labelledby="demo-char-tab-relationships"
              style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
            >
              <CharacterRelationsBlock
                readOnly
                activeId={active.id}
                characters={characters}
                relationships={relationships}
                events={events}
                chapters={chapters}
                chapterId={target.at ?? ''}
                onChapterChange={(at) => onOpen({ ...target, at }, true)}
                openId={target.relationId}
                onOpenChange={(relationId) => onOpen({ ...target, relationId })}
                onSelectCharacter={onSelectChar}
                onNavigateChapter={onOpenChapter}
                onCreate={refuse}
                onDelete={refuse}
                onLabelChange={refuse}
                onSaveEvent={noopAsync}
                onDeleteEvent={noopAsync}
              />
            </div>
          )}

          <OwnBookHint>
            {activeTab === 'info'
              ? 'Загрузите рукопись, и студия сама предложит список героев из её текста.'
              : 'В своей книге вы отмечаете, в какой главе отношения изменились и почему.'}
          </OwnBookHint>
        </div>
      </div>
    </main>
  );
}

interface DemoMapViewProps {
  locations: Location[];
  connections: LocationConnection[];
  chaptersByLocation: Map<string, ChapterRef[]>;
  target: DemoTarget;
  onOpen: (target: DemoTarget, replace?: boolean) => void;
  onOpenChapter: (chapterId: string) => void;
}

export function DemoMapView({
  locations,
  connections,
  chaptersByLocation,
  target,
  onOpen,
  onOpenChapter,
}: DemoMapViewProps) {
  return (
    <main style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: 'var(--bg-void)' }}>
      <WorldMap
        readOnly
        locations={locations}
        connections={connections}
        bgUrl={null}
        template="parchment"
        mode="pan"
        stamps={[]}
        chaptersByLocation={chaptersByLocation}
        onOpenChapter={onOpenChapter}
        initialSelectedId={target.locId ?? null}
        onSelectionChange={(locId) => { if (locId !== (target.locId ?? null)) onOpen({ view: 'map', locId }, true); }}
        onUpdate={noop}
        onCreate={noop}
        onDelete={noop}
        onCreateConnection={noopAsync}
        onDeleteConnection={noop}
        onUpdateConnection={noop}
        onCreateStamp={noop}
        onUpdateStamp={noop}
        onDeleteStamp={noop}
      />
    </main>
  );
}
