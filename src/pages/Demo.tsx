import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EditorHybrid } from '../components/EditorHybrid';
import { DemoBanner } from '../components/DemoBanner';
import { Dialog } from '../components/Dialog';
import { Sidebar } from '../components/Sidebar/Sidebar';
import { usePageMeta } from '../lib/usePageMeta';
import { useResponsive } from '../lib/useResponsive';
import { countWords, type ChapterMeta, type ChapterActions, type ChapterStatus } from '../lib/chapters';
import { getNextChapterTitle, recalculateBookChapterTitles } from '../lib/chapterNumbering';
import {
  DEMO_BOOK, DEMO_BOOK_ID, DEMO_CHAPTERS, DEMO_CHARACTERS, DEMO_CONNECTIONS, DEMO_CONTENT, DEMO_LOCATIONS,
  DEMO_RELATIONSHIP_EVENTS, DEMO_RELATIONSHIPS, demoChapter, demoMembers,
} from '../lib/demoBook';
import { DemoCastContext, type DemoCast } from '../lib/demoCast';
import { demoTargetFromBookLink, readDemoTarget, writeDemoTarget, type DemoTarget } from '../lib/demoLinks';
import { htmlToText } from '../lib/htmlUtils';
import { locationChapters } from '../lib/locationMentions';

// Граф и карта тяжёлые: первый экран демо — текст, и ждать их он не должен.
const loadWorldViews = () => import('../components/DemoWorldViews');
const DemoCharactersView = lazy(() => loadWorldViews().then((m) => ({ default: m.DemoCharactersView })));
const DemoMapView = lazy(() => loadWorldViews().then((m) => ({ default: m.DemoMapView })));

// Защищённые ссылки демо открывают объяснение, пока посетитель сам не выберет вход.
const GUARDED_PREFIXES = ['/books', '/dictionary', '/admin'];

// Что показать вместо закрытого раздела: ключ — часть адреса после книги.
const CLOSED_SECTIONS: Record<string, { title: string; text: string }> = {
  '': { title: 'Дэшборд', text: 'Обзор книги: сколько написано, цель и глава, с которой продолжить.' },
  outline: { title: 'Структура', text: 'Все главы с синопсисами и статусами. Порядок меняется перетаскиванием.' },
  timeline: { title: 'Хронология', text: 'События истории по порядку, списком или лентой. Событие можно привязать к главе.' },
  encyclopedia: { title: 'Энциклопедия', text: 'Статьи о том, что важно помнить. Название статьи подсвечивается в тексте главы, описание открывается по наведению.' },
  notes: { title: 'Заметки', text: 'Идеи, вопросы и задачи по всей книге или по отдельной главе, с поиском.' },
};
const OTHER_SECTION = { title: 'Раздел доступен в студии', text: 'В демо открыты рукопись, персонажи и карта мира. Остальное — в своей книге, после бесплатной регистрации.' };

function closedSection(href: string) {
  const path = href.split(/[?#]/)[0].replace(/\/$/, '');
  const book = `/books/${DEMO_BOOK_ID}`;
  if (path !== book && !path.startsWith(`${book}/`)) return OTHER_SECTION;
  const known = CLOSED_SECTIONS[path.slice(book.length + 1)];
  return known
    ? { ...known, text: `${known.text} В демо раздел закрыт, он откроется в вашей книге после бесплатной регистрации.` }
    : OTHER_SECTION;
}

export default function Demo() {
  usePageMeta({
    title: 'Демо — Авторская студия',
    description: 'Попробуйте редактор Авторской студии без регистрации: живой текст, главы, режимы письма.',
    path: '/demo',
    noindex: true,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const target = useMemo(() => readDemoTarget(searchParams), [searchParams]);
  const activeView = target.view;

  const { isMobile } = useResponsive();
  const [showSectionAccess, setShowSectionAccess] = useState(false);
  // Отдельно от showSectionAccess: текст не должен меняться, пока окно закрывается.
  const [section, setSection] = useState(OTHER_SECTION);
  const blockedElement = useRef<HTMLElement | null>(null);
  const [chapters, setChapters] = useState<ChapterMeta[]>(DEMO_CHAPTERS);
  const [contentMap, setContentMap] = useState<Record<string, string>>(DEMO_CONTENT);
  const [openedByKeyboard, setOpenedByKeyboard] = useState<string | null>(null);

  // Открытая глава живёт в адресе: её можно прислать ссылкой, а «Назад» возвращает к прежней.
  // Из других разделов возвращаемся к той, что была открыта последней.
  const lastChapterId = useRef<string | undefined>(undefined);
  if (activeView === 'editor') lastChapterId.current = target.chapterId;
  const activeChapter = chapters.find((c) => c.id === lastChapterId.current) ?? chapters[0] ?? null;
  const activeId = activeChapter?.id ?? '';
  const activeContent = contentMap[activeId] ?? '';

  const openTarget = useCallback((next: DemoTarget, replace = false) => {
    setOpenedByKeyboard(null);
    setSearchParams((current) => writeDemoTarget(current, next), { replace });
  }, [setSearchParams]);
  const openChapter = useCallback((chapterId?: string) => openTarget({ view: 'editor', chapterId }), [openTarget]);

  // У редактора и у разделов рядом с ним разные экземпляры меню: фокус с клавиатуры переносим сами.
  // Признак не сбрасывается после переноса: при двух быстрых нажатиях раздел сменится дважды.
  const keepMenuFocus = useRef(false);
  useEffect(() => {
    if (!keepMenuFocus.current) return;
    document.querySelector<HTMLElement>('.demo-shell nav [aria-current="page"]')?.focus();
  }, [activeView]);

  const chapterActions: ChapterActions = {
    onSelectChapter: openChapter,
    onCreateChapter: () => {
      const id = crypto.randomUUID();
      setChapters((prev) => [...prev, demoChapter(id, { title: getNextChapterTitle(prev), position: prev.length })]);
      openChapter(id);
      return id;
    },
    onStatusChange: (id, status: ChapterStatus) =>
      setChapters((prev) => prev.map((c) => (c.id === id ? { ...c, status } : c))),
    onTypeChange: (id, type) =>
      setChapters((prev) => recalculateBookChapterTitles(prev, id, type).nextChapters),
    onDeleteChapter: (id) => {
      const next = chapters.filter((c) => c.id !== id);
      setChapters(next);
      if (id === activeId) openTarget({ view: 'editor', chapterId: next[0]?.id }, true);
    },
  };

  const handleContentChange = (html: string) => {
    setContentMap((prev) => ({ ...prev, [activeId]: html }));
    const words = countWords(html);
    setChapters((prev) => prev.map((c) => (c.id === activeId ? { ...c, words } : c)));
  };

  const handleTitleChange = (title: string) =>
    setChapters((prev) => prev.map((c) => (c.id === activeId ? { ...c, title } : c)));

  // «Манускрипт» в меню и «К тексту» возвращают к той же главе.
  const bookLink = useCallback((href: string) => {
    const next = demoTargetFromBookLink(href);
    return next?.view === 'editor' && !next.chapterId ? { ...next, chapterId: lastChapterId.current } : next;
  }, []);

  const handleCaptureClick = (e: MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    const next = bookLink(href);
    if (next) {
      e.preventDefault();
      e.stopPropagation();
      // Enter даёт click без счётчика (detail 0), мышь и касание — с ним.
      keepMenuFocus.current = e.detail === 0;
      openTarget(next);
      return;
    }
    if (GUARDED_PREFIXES.some((p) => href.startsWith(p))) {
      e.preventDefault();
      e.stopPropagation();
      blockedElement.current = anchor;
      setSection(closedSection(href));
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
    const next = path ? bookLink(path) : null;
    if (next) {
      keepMenuFocus.current = false;
      openTarget(next);
      return;
    }
    blockedElement.current = document.activeElement as HTMLElement | null;
    setSection(closedSection(path ?? ''));
    setShowSectionAccess(true);
  }, [bookLink, openTarget]);

  // Состав главы считается по текущему тексту: стёрли имя — героя в панели нет.
  const cast = useMemo<DemoCast>(() => ({
    characters: DEMO_CHARACTERS,
    relationships: DEMO_RELATIONSHIPS,
    relationshipEvents: DEMO_RELATIONSHIP_EVENTS,
    chapters,
    locations: DEMO_LOCATIONS,
    membersOf: (chapterId) => demoMembers(DEMO_CHARACTERS, contentMap[chapterId] ?? ''),
    textOf: (chapterId) => contentMap[chapterId] ?? '',
    openSection,
  }), [chapters, contentMap, openSection]);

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
    keepMenuFocus.current = false;
    openChapter(chapterId);
  }, [openChapter]);

  // В «Персонажах» и на карте то же меню, что и у редактора, но главы там только открываются: это режим чтения.
  // На телефоне разделы переключает полоса сверху.
  const worldSidebar = activeView !== 'editor' && !isMobile && (
    <div style={{ width: 260, flexShrink: 0, minHeight: 0 }}>
      <Sidebar
        demo
        demoSection={activeView}
        book={DEMO_BOOK}
        chapters={chapters}
        chapterActions={{ onSelectChapter: openChapterFromWorld, onOpenedByKeyboard: setOpenedByKeyboard }}
      />
    </div>
  );

  return (
    <div
      className="as demo-shell"
      onClickCapture={handleCaptureClick}
    >
      <DemoBanner readOnly={activeView !== 'editor'} />
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <DemoCastContext.Provider value={cast}>
          {worldSidebar}
          <div style={{ flex: 1, minWidth: 0 }}>
          <Suspense fallback={<div className="page-fill--center"><div className="page-spinner" /></div>}>
          {activeView === 'characters' ? (
            <DemoCharactersView
              characters={DEMO_CHARACTERS}
              relationships={DEMO_RELATIONSHIPS}
              events={DEMO_RELATIONSHIP_EVENTS}
              chapters={chapters}
              chaptersByCharacter={chaptersByCharacter}
              target={target}
              onOpen={openTarget}
              onOpenChapter={openChapterFromWorld}
              onBackToEditor={() => openChapter(lastChapterId.current)}
            />
          ) : activeView === 'map' ? (
            <DemoMapView
              locations={DEMO_LOCATIONS}
              connections={DEMO_CONNECTIONS}
              chaptersByLocation={chaptersByLocation}
              target={target}
              onOpen={openTarget}
              onOpenChapter={openChapterFromWorld}
              onBackToEditor={() => openChapter(lastChapterId.current)}
            />
          ) : (
            <EditorHybrid
              demo
              openedByKeyboard={openedByKeyboard}
              book={DEMO_BOOK}
              chapters={chapters}
              activeChapter={activeChapter}
              activeContent={activeContent}
              chapterActions={chapterActions}
              onContentChange={handleContentChange}
              onTitleChange={handleTitleChange}
            />
          )}
          </Suspense>
          </div>
        </DemoCastContext.Provider>
      </div>
      <Dialog
        open={showSectionAccess}
        onClose={closeSectionAccess}
        labelledBy="demo-section-access-title"
        describedBy="demo-section-access-description"
      >
        <div>
          <h2 id="demo-section-access-title" className="dialog__title">{section.title}</h2>
          <p id="demo-section-access-description" className="dialog__desc">
            {section.text}
          </p>
        </div>
        <div className="dialog__actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={closeSectionAccess}>Продолжить в демо</button>
          <Link className="btn btn--primary" to="/login?tab=signup">Начать свою книгу бесплатно</Link>
        </div>
      </Dialog>
    </div>
  );
}
