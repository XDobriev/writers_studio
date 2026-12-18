import { useCallback, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EditorHybrid } from '../components/EditorHybrid';
import { DemoBanner } from '../components/DemoBanner';
import { DemoCharactersView, DemoMapView, type DemoCharTab } from '../components/DemoWorldViews';
import { Dialog } from '../components/Dialog';
import { NOVEL, SAMPLE_PROSE } from '../data/sample';
import { SAMPLE_CHAPTERS } from '../data/sampleChapters';
import { usePageMeta } from '../lib/usePageMeta';
import { countWords, type ChapterMeta, type ChapterActions, type ChapterStatus } from '../lib/chapters';
import { getNextChapterTitle, recalculateBookChapterTitles } from '../lib/chapterNumbering';
import {
  DemoCastContext,
  demoCharacters,
  demoConnections,
  demoLocations,
  demoMembers,
  demoRelationships,
  type DemoCast,
} from '../lib/demoCast';
import { htmlToText } from '../lib/htmlUtils';
import { locationChapters } from '../lib/locationMentions';
import type { Book } from '../lib/supabase';

const DEMO_TS = '2026-05-08T14:32:00Z';

// UUID-формат (не существующий в базе), а не 'demo' — иначе Postgrest отвечает 400
// (invalid input syntax for type uuid) на каждый запрос notes/characters/snapshots
// вместо пустого результата, и демо-страница шлёт постоянные ошибки в прод-БД.
const DEMO_BOOK_ID = '00000000-0000-0000-0000-000000000001';
const DEMO_USER_ID = '00000000-0000-0000-0000-000000000002';
const demoChapterId = (num: number) => `00000000-0000-0000-0000-${String(1000 + num).padStart(12, '0')}`;

// Первая глава — с оформлением витрины (пометки на полях, правки), остальные — как в демо-книге.
const DEMO_TEXTS = [SAMPLE_PROSE, ...SAMPLE_CHAPTERS.slice(1).map((c) => c.content)];

const DEMO_BOOK: Book = {
  id: DEMO_BOOK_ID,
  user_id: DEMO_USER_ID,
  imported_words: 0, is_sample: false,
  title: NOVEL.title,
  author: NOVEL.author,
  genre: NOVEL.genre,
  genres: [NOVEL.genre],
  cover: null,
  daily_goal: 500,
  goal: 90000,
  words: DEMO_TEXTS.reduce((sum, text) => sum + countWords(text), 0),
  share_token: null,
  map_bg_url: null,
  map_template: null,
  series_id: null,
  series_order: null,
  created_at: '2026-05-01T00:00:00Z',
  updated_at: DEMO_TS,
};

const INITIAL_CHAPTERS: ChapterMeta[] = NOVEL.chapters.map((c, i) => ({
  id: demoChapterId(c.num),
  book_id: DEMO_BOOK_ID,
  user_id: DEMO_USER_ID,
  title: c.title,
  position: i,
  synopsis: SAMPLE_CHAPTERS[i].synopsis,
  words: countWords(DEMO_TEXTS[i]),
  status: c.status,
  created_at: DEMO_TS,
  updated_at: DEMO_TS,
}));

const INITIAL_CONTENT: Record<string, string> = Object.fromEntries(
  NOVEL.chapters.map((c, i) => [demoChapterId(c.num), DEMO_TEXTS[i]]),
);

const DEMO_CHARACTERS = demoCharacters(DEMO_BOOK_ID, DEMO_USER_ID);
const DEMO_RELATIONSHIPS = demoRelationships(DEMO_BOOK_ID, DEMO_USER_ID, DEMO_CHARACTERS);
const DEMO_LOCATIONS = demoLocations(DEMO_BOOK_ID, DEMO_USER_ID);
const DEMO_CONNECTIONS = demoConnections(DEMO_BOOK_ID, DEMO_USER_ID, DEMO_LOCATIONS);

type DemoView = 'editor' | 'characters' | 'map';

// Защищённые ссылки демо открывают объяснение, пока посетитель сам не выберет вход.
const GUARDED_PREFIXES = ['/books', '/dictionary', '/admin'];

function parseDemoTarget(href: string): {
  view: DemoView;
  charId?: string;
  tab?: DemoCharTab;
  locId?: string | null;
} | null {
  try {
    const url = new URL(href, 'https://demo.local');
    const path = url.pathname.replace(/\/$/, '');
    if (path === `/books/${DEMO_BOOK_ID}/editor`) {
      return { view: 'editor' };
    }
    if (path === `/books/${DEMO_BOOK_ID}/characters`) {
      const charId = url.searchParams.get('char') ?? url.searchParams.get('character') ?? undefined;
      const tab: DemoCharTab = url.searchParams.get('view') === 'relationships' ? 'relationships' : 'info';
      return { view: 'characters', charId, tab };
    }
    if (path === `/books/${DEMO_BOOK_ID}/map`) {
      return { view: 'map', locId: url.searchParams.get('loc') };
    }
    return null;
  } catch {
    return null;
  }
}

export default function Demo() {
  usePageMeta({
    title: 'Демо — Авторская студия',
    description: 'Попробуйте редактор Авторской студии без регистрации: живой текст, главы, режимы письма.',
    path: '/demo',
    noindex: true,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view');
  const activeView: DemoView = viewParam === 'characters' || viewParam === 'map' ? viewParam : 'editor';
  const activeCharId = searchParams.get('char') ?? DEMO_CHARACTERS[0]?.id ?? '';
  const activeCharTab: DemoCharTab = searchParams.get('tab') === 'relationships' ? 'relationships' : 'info';
  const activeLocId = searchParams.get('loc');

  const [showSectionAccess, setShowSectionAccess] = useState(false);
  const blockedElement = useRef<HTMLElement | null>(null);
  const [chapters, setChapters] = useState<ChapterMeta[]>(INITIAL_CHAPTERS);
  const [contentMap, setContentMap] = useState<Record<string, string>>(INITIAL_CONTENT);
  const [activeId, setActiveId] = useState<string>(demoChapterId(1));

  const setDemoView = useCallback((
    view: DemoView,
    opts?: { charId?: string; tab?: DemoCharTab; locId?: string | null },
  ) => {
    const next = new URLSearchParams();
    if (view !== 'editor') next.set('view', view);
    if (view === 'characters') {
      if (opts?.charId) next.set('char', opts.charId);
      if (opts?.tab === 'relationships') next.set('tab', 'relationships');
    } else if (view === 'map' && opts?.locId) {
      next.set('loc', opts.locId);
    }
    setSearchParams(next, { replace: false });
  }, [setSearchParams]);

  const activeChapter = chapters.find((c) => c.id === activeId) ?? null;
  const activeContent = contentMap[activeId] ?? '';

  const chapterActions: ChapterActions = {
    onSelectChapter: (id) => setActiveId(id),
    onCreateChapter: () => {
      const id = crypto.randomUUID();
      setChapters((prev) => [
        ...prev,
        {
          id,
          book_id: DEMO_BOOK_ID,
          user_id: DEMO_USER_ID,
          title: getNextChapterTitle(prev),
          position: prev.length,
          synopsis: '',
          words: 0,
          status: 'draft',
          created_at: DEMO_TS,
          updated_at: DEMO_TS,
        },
      ]);
      setActiveId(id);
    },
    onStatusChange: (id, status: ChapterStatus) =>
      setChapters((prev) => prev.map((c) => (c.id === id ? { ...c, status } : c))),
    onTypeChange: (id, type) =>
      setChapters((prev) => recalculateBookChapterTitles(prev, id, type).nextChapters),
    onDeleteChapter: (id) =>
      setChapters((prev) => {
        const next = prev.filter((c) => c.id !== id);
        if (id === activeId) setActiveId(next[0]?.id ?? '');
        return next;
      }),
  };

  const handleContentChange = (html: string) => {
    setContentMap((prev) => ({ ...prev, [activeId]: html }));
    const words = countWords(html);
    setChapters((prev) => prev.map((c) => (c.id === activeId ? { ...c, words } : c)));
  };

  const handleTitleChange = (title: string) =>
    setChapters((prev) => prev.map((c) => (c.id === activeId ? { ...c, title } : c)));

  const handleCaptureClick = (e: MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    const target = parseDemoTarget(href);
    if (target) {
      e.preventDefault();
      e.stopPropagation();
      setDemoView(target.view, target);
      return;
    }
    if (GUARDED_PREFIXES.some((p) => href.startsWith(p))) {
      e.preventDefault();
      e.stopPropagation();
      blockedElement.current = anchor;
      setShowSectionAccess(true);
    }
  };

  const closeSectionAccess = () => {
    setShowSectionAccess(false);
    // Мобильная панель при перерисовке фокусируется сама. Возвращаем фокус на ссылку после неё.
    requestAnimationFrame(() => {
      // Кнопка из карточки героя удаляется вместе с карточкой: тогда фокус возвращается в текст.
      const from = blockedElement.current;
      const target = from?.isConnected && from !== document.body ? from : document.querySelector<HTMLElement>('.demo-shell .tiptap');
      target?.focus({ preventScroll: true });
    });
  };

  const openSection = useCallback((path?: string) => {
    if (path) {
      const target = parseDemoTarget(path);
      if (target) {
        setDemoView(target.view, target);
        return;
      }
    }
    blockedElement.current = document.activeElement as HTMLElement | null;
    setShowSectionAccess(true);
  }, [setDemoView]);

  // Состав главы считается по текущему тексту: стёрли имя — героя в панели нет.
  const cast = useMemo<DemoCast>(() => ({
    characters: DEMO_CHARACTERS,
    relationships: DEMO_RELATIONSHIPS,
    locations: DEMO_LOCATIONS,
    membersOf: (chapterId) => demoMembers(DEMO_CHARACTERS, contentMap[chapterId] ?? ''),
    openSection,
  }), [contentMap, openSection]);

  // Упоминания по всем главам нужны только разделам: в редакторе не пересчитывать их на каждое нажатие.
  const worldChapters = useMemo(() => (activeView === 'editor' ? [] : chapters), [activeView, chapters]);

  const chaptersByCharacter = useMemo(() => {
    const map = new Map<string, ChapterMeta[]>();
    for (const ch of worldChapters) {
      for (const row of demoMembers(DEMO_CHARACTERS, contentMap[ch.id] ?? '')) {
        const list = map.get(row.character_id) ?? [];
        list.push(ch);
        map.set(row.character_id, list);
      }
    }
    return map;
  }, [worldChapters, contentMap]);

  const chaptersByLocation = useMemo(
    () => locationChapters(
      worldChapters.map((ch) => ({
        id: ch.id,
        title: ch.title,
        position: ch.position,
        text: htmlToText(contentMap[ch.id] ?? ''),
      })),
      DEMO_LOCATIONS,
    ),
    [worldChapters, contentMap],
  );

  const openChapterFromWorld = useCallback((chapterId: string) => {
    setActiveId(chapterId);
    setDemoView('editor');
  }, [setDemoView]);

  return (
    <div
      className="as demo-shell"
      onClickCapture={handleCaptureClick}
    >
      <DemoBanner />
      <div style={{ flex: 1, minHeight: 0 }}>
        <DemoCastContext.Provider value={cast}>
          {activeView === 'characters' ? (
            <DemoCharactersView
              characters={DEMO_CHARACTERS}
              relationships={DEMO_RELATIONSHIPS}
              chaptersByCharacter={chaptersByCharacter}
              activeCharId={activeCharId}
              activeTab={activeCharTab}
              onSelectChar={(charId) => setDemoView('characters', { charId, tab: activeCharTab })}
              onSelectTab={(tab) => setDemoView('characters', { charId: activeCharId, tab })}
              onOpenChapter={openChapterFromWorld}
              onBackToEditor={() => setDemoView('editor')}
              onOpenMap={() => setDemoView('map')}
            />
          ) : activeView === 'map' ? (
            <DemoMapView
              locations={DEMO_LOCATIONS}
              connections={DEMO_CONNECTIONS}
              chaptersByLocation={chaptersByLocation}
              initialLocationId={activeLocId}
              onOpenChapter={openChapterFromWorld}
              onBackToEditor={() => setDemoView('editor')}
              onOpenCharacters={() => setDemoView('characters', { charId: activeCharId })}
            />
          ) : (
            <EditorHybrid
              demo
              book={DEMO_BOOK}
              chapters={chapters}
              activeChapter={activeChapter}
              activeContent={activeContent}
              chapterActions={chapterActions}
              onContentChange={handleContentChange}
              onTitleChange={handleTitleChange}
            />
          )}
        </DemoCastContext.Provider>
      </div>
      <Dialog
        open={showSectionAccess}
        onClose={closeSectionAccess}
        labelledBy="demo-section-access-title"
        describedBy="demo-section-access-description"
      >
        <div>
          <h2 id="demo-section-access-title" className="dialog__title">Раздел доступен в студии</h2>
          <p id="demo-section-access-description" className="dialog__desc">
            В демо открыты редактор, карточка героя с отношениями и карта мира. Войдите или создайте аккаунт, чтобы открыть остальные разделы и сохранить свою книгу.
          </p>
        </div>
        <div className="dialog__actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={closeSectionAccess}>Продолжить в демо</button>
          <Link className="btn btn--primary" to="/login?tab=signup">Зарегистрироваться</Link>
        </div>
      </Dialog>
    </div>
  );
}
