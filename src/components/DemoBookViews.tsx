// Хронология, энциклопедия и доска глав учебной книги в /demo. Списки и карточки — те же, что в книге автора.
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import '../styles/encyclopedia.css';
import type { ChapterMeta, ChapterStatus } from '../lib/chapters';
import { DEMO_BOOK_ID } from '../lib/demoBook';
import type { DemoTarget } from '../lib/demoLinks';
import { dndAccessibility } from '../lib/dndAccessibility';
import { articleCategories, filterArticles, type Article, type CategoryFilter } from '../lib/encyclopedia';
import { TYPE_COLORS, TYPE_LABELS, type TimelineEvent, type TypeFilter } from '../lib/timeline';
import { useFocusAfterDelete, useFocusIfLost } from '../lib/useModalFocus';
import { useResponsive } from '../lib/useResponsive';
import { ArticleEditor } from './ArticleEditor';
import { ArticleList } from './ArticleList';
import { SortableCorkCard } from './CorkCard';
import { Icon } from './Icon';
import { OwnBookHint } from './OwnBookLinks';
import { chapterLabel } from './TimelineEventSummary';
import { eventLinksLabel, type Named } from './EventLinks';
import { TimelineFilters } from './TimelineFilters';

const chapterHref = (id: string) => `/books/${DEMO_BOOK_ID}/editor?chapter=${id}`;
const noop = () => {};

export function DemoTimelineView({ events, chapters, people, places }: {
  events: TimelineEvent[];
  chapters: ChapterMeta[];
  people: readonly Named[];
  places: readonly Named[];
}) {
  const [filter, setFilter] = useState<TypeFilter>('all');
  const shown = events.filter((e) => filter === 'all' || e.type === filter);
  return (
    <main className="workspace-main">
      <h1 className="demo-view__title">Хронология</h1>
      <TimelineFilters variant="inline" filter={filter} onFilter={setFilter} />
      <div className="demo-view__body">
        <ol className="demo-events">
          {shown.map((e) => {
            const chapter = chapterLabel(e.chapter_id, chapters);
            const links = eventLinksLabel(e, people, places);
            return (
              <li key={e.id} className="tl-summary-wrap">
                <span className="tl-summary-dot" style={{ background: TYPE_COLORS[e.type] }} aria-hidden="true" />
                <article className="demo-event" style={{ borderTopColor: TYPE_COLORS[e.type] }}>
                  <p className="tl-summary__meta">{e.era} · {TYPE_LABELS[e.type]}</p>
                  <h2>{e.title}</h2>
                  <p>{e.description}</p>
                  {links && <p className="tl-summary__meta">{links}</p>}
                  {chapter && <Link className="demo-event__chapter" to={chapterHref(e.chapter_id!)}>Глава {chapter}</Link>}
                </article>
              </li>
            );
          })}
        </ol>
        <OwnBookHint>В своей книге вы записываете события сами, отмечаете участников, место и главу и меняете порядок перетаскиванием.</OwnBookHint>
      </div>
    </main>
  );
}

export function DemoEncyclopediaView({ articles, target, onOpen }: {
  articles: Article[];
  target: DemoTarget;
  onOpen: (target: DemoTarget) => void;
}) {
  const { isTablet: single } = useResponsive();
  const [filter, setFilter] = useState<CategoryFilter>({ kind: 'all' });
  const [query, setQuery] = useState('');
  const categories = useMemo(() => articleCategories(articles), [articles]);
  const filtered = filterArticles(articles, query, filter);
  // Рядом со списком всегда открыта какая-то статья; на узком экране сначала список.
  const active = articles.find((a) => a.id === target.articleId) ?? (single ? null : filtered[0] ?? articles[0]);
  const open = (articleId: string | null) => onOpen({ view: 'encyclopedia', articleId });
  const lastId = useRef<string | undefined>(undefined);
  if (active) lastId.current = active.id;
  useFocusIfLost(single ? active?.id ?? null : 'both', () => document.querySelector<HTMLElement>(
    active ? '.demo-back' : `[data-focus-id="${lastId.current}"]`,
  ));

  return (
    <main className="workspace-main">
      {single && active ? (
        <button type="button" className="demo-back" onClick={() => open(null)}><Icon name="arrows" size={14} /> Все статьи</button>
      ) : active ? <div className="demo-view__title">Энциклопедия</div> : <h1 className="demo-view__title">Энциклопедия</h1>}
      <div className={'en-body' + (single ? ' en-body--single' : '')}>
        {(!single || !active) && (
          <ArticleList
            articles={filtered}
            activeId={active?.id ?? null}
            onSelect={open}
            query={query}
            onQuery={setQuery}
            categories={categories}
            hasUncategorized={false}
            filter={filter}
            onFilter={setFilter}
          />
        )}
        {active && (
          <div className="en-scroll" key={active.id}>
            <ArticleEditor article={active} categories={categories} onChange={noop} status="" statusIsError={false} readOnly isNew={false} />
            <OwnBookHint>В своей книге статью можно завести прямо из текста главы: выделите слово и нажмите «В энциклопедию».</OwnBookHint>
          </div>
        )}
      </div>
    </main>
  );
}

const POINTER = { activationConstraint: { distance: 8 } };
const KEYBOARD = { coordinateGetter: sortableKeyboardCoordinates };

export function DemoStructureView({ chapters, onReorder, onStatusChange, onSynopsisChange, onDeleteChapter, onReset }: {
  chapters: ChapterMeta[];
  onReorder: (next: ChapterMeta[]) => void;
  onStatusChange: (id: string, status: ChapterStatus) => void;
  onSynopsisChange: (id: string, synopsis: string) => void;
  onDeleteChapter: (id: string) => void;
  /** Нет — доска ещё в исходном виде. */
  onReset?: () => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, POINTER), useSensor(KeyboardSensor, KEYBOARD));
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusAfterDelete = useFocusAfterDelete(chapters, titleRef);
  useFocusIfLost(!!onReset, () => titleRef.current); // «Вернуть исходный вид» исчезает от своего же нажатия
  const drop = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const at = (id: unknown) => chapters.findIndex((c) => c.id === id);
    onReorder(arrayMove(chapters, at(active.id), at(over.id)).map((c, position) => ({ ...c, position })));
  };
  return (
    <main className="workspace-main">
      <div className="demo-view__title">
        <h1 ref={titleRef} tabIndex={-1}>Доска глав</h1>
        <p>Перетащите карточку, и глава встанет на новое место.</p>
        {onReset && <button type="button" className="btn btn--sm" onClick={onReset}>Вернуть исходный вид</button>}
      </div>
      <div className="corkboard-body">
        <DndContext accessibility={dndAccessibility} sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
          <SortableContext items={chapters.map((c) => c.id)} strategy={rectSortingStrategy}>
            <div className="corkboard-grid" data-filter="all">
              {chapters.map((c, index) => (
                <SortableCorkCard
                  key={c.id}
                  demo
                  c={c}
                  index={index}
                  href={chapterHref(c.id)}
                  onStatusChange={onStatusChange}
                  onDeleteChapter={(id) => { focusAfterDelete(id, chapters); onDeleteChapter(id); }}
                  onSynopsisChange={async (id, synopsis) => { onSynopsisChange(id, synopsis); return true; }}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
        <OwnBookHint>Рукопись из Word разойдётся по главам сама, если в ней есть заголовки.</OwnBookHint>
      </div>
    </main>
  );
}
