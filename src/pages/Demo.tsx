import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EditorHybrid } from '../components/EditorHybrid';
import { DemoBanner } from '../components/DemoBanner';
import { DemoGuide } from '../components/DemoGuide';
import { DemoNav } from '../components/DemoNav';
import { Dialog } from '../components/Dialog';
import { OwnBookLinks } from '../components/OwnBookLinks';
import { Sidebar } from '../components/Sidebar/Sidebar';
import { usePageMeta } from '../lib/usePageMeta';
import { useResponsive } from '../lib/useResponsive';
import { countWords, type ChapterMeta, type ChapterActions, type ChapterStatus } from '../lib/chapters';
import { recalculateBookChapterTitles } from '../lib/chapterNumbering';
import {
  DEMO_ARTICLES, DEMO_BOOK, DEMO_BOOK_ID, DEMO_CHAPTERS, DEMO_CHARACTERS, DEMO_CONNECTIONS, DEMO_CONTENT, DEMO_LOCATIONS,
  DEMO_NOTES, DEMO_RELATIONSHIP_EVENTS, DEMO_RELATIONSHIPS, DEMO_TIMELINE, demoChapter, demoChapterId, demoMembers, demoNote,
  restoredChapters, sameOutline,
} from '../lib/demoBook';
import { featuresOf, startDemoVisit, trackDemoAction, trackDemoFeature, trackDemoGuide, trackDemoGuideStep } from '../lib/demoAnalytics';
import { useDemoGuide, type GuideStep } from '../lib/demoGuide';
import { DemoCastContext, type DemoCast, type DemoNoteActions } from '../lib/demoCast';
import { demoTargetFromBookLink, readDemoTarget, writeDemoTarget, type DemoTarget } from '../lib/demoLinks';
import { htmlToText } from '../lib/htmlUtils';
import { locationChapters } from '../lib/locationMentions';
import type { Note } from '../lib/notes';
import { useFocusIfLost } from '../lib/useModalFocus';

// Граф и карта тяжёлые: первый экран демо — текст, и ждать их он не должен.
const loadWorldViews = () => import('../components/DemoWorldViews');
const DemoCharactersView = lazy(() => loadWorldViews().then((m) => ({ default: m.DemoCharactersView })));
const DemoMapView = lazy(() => loadWorldViews().then((m) => ({ default: m.DemoMapView })));
const loadBookViews = () => import('../components/DemoBookViews');
const DemoTimelineView = lazy(() => loadBookViews().then((m) => ({ default: m.DemoTimelineView })));
const DemoEncyclopediaView = lazy(() => loadBookViews().then((m) => ({ default: m.DemoEncyclopediaView })));
const DemoStructureView = lazy(() => loadBookViews().then((m) => ({ default: m.DemoStructureView })));

// Шаги знакомства: Иней, её связь с Лето и Корна.
const INEY = DEMO_CHARACTERS.find((c) => c.name === 'Иней Ворон')!.id;
const LETO = DEMO_CHARACTERS.find((c) => c.name === 'Лето Маркис')!.id;
const INEY_AND_LETO = DEMO_RELATIONSHIPS.find((r) => [r.char_a_id, r.char_b_id].sort().join() === [INEY, LETO].sort().join())!.id;
const KORNA = DEMO_LOCATIONS.find((l) => l.name === 'Корна')!.id;

// Защищённые ссылки демо открывают объяснение, пока посетитель сам не выберет вход.
const GUARDED_PREFIXES = ['/books', '/dictionary', '/admin'];

// Что показать вместо закрытого раздела: ключ — часть адреса после книги.
const CLOSED_SECTIONS: Record<string, { title: string; text: string }> = {
  '': { title: 'Дэшборд', text: 'Обзор книги: сколько написано, цель и глава, с которой продолжить.' },
  notes: { title: 'Заметки', text: 'Все заметки книги в одном списке, с поиском. Заметки главы видны в демо рядом с её текстом.' },
};
const OTHER_SECTION = { title: 'Раздел доступен в студии', text: 'Он откроется в вашей книге после бесплатной регистрации.' };

function closedSection(href: string) {
  const path = href.split(/[?#]/)[0].replace(/\/$/, '');
  const book = `/books/${DEMO_BOOK_ID}`;
  if (path !== book && !path.startsWith(`${book}/`)) return OTHER_SECTION;
  const known = CLOSED_SECTIONS[path.slice(book.length + 1)];
  return known
    ? { ...known, text: `${known.text} Раздел откроется в вашей книге после бесплатной регистрации.` }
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
  const [notes, setNotes] = useState<Note[]>(DEMO_NOTES);
  const [openedByKeyboard, setOpenedByKeyboard] = useState<string | null>(null);

  // Открытая глава живёт в адресе: её можно прислать ссылкой, а «Назад» возвращает к прежней.
  // Из других разделов возвращаемся к той, что была открыта последней.
  const lastChapterId = useRef<string | undefined>(undefined);
  if (activeView === 'editor') lastChapterId.current = target.chapterId;
  // Без номера в адресе — первая глава учебной книги, даже если карточки на доске переставлены.
  const activeChapter = chapters.find((c) => c.id === (lastChapterId.current ?? DEMO_CHAPTERS[0].id)) ?? chapters[0] ?? null;
  const activeId = activeChapter?.id ?? '';
  const activeContent = contentMap[activeId] ?? '';

  // Куда уже идём: пока тяжёлый раздел рисуется, searchParams ещё прежние, и второе нажатие подряд терялось.
  const asked = useRef(searchParams.toString());
  useEffect(() => { asked.current = searchParams.toString(); }, [searchParams]);
  const openTarget = useCallback((next: DemoTarget, replace = false) => {
    setOpenedByKeyboard(null);
    const params = writeDemoTarget(searchParams, next);
    // Тот же адрес не добавляет шаг в историю: «Назад» иначе не сработала бы с первого раза.
    if (params.toString() === asked.current) return;
    asked.current = params.toString();
    setSearchParams(params, { replace });
  }, [searchParams, setSearchParams]);
  const openChapter = useCallback((chapterId?: string) => openTarget({ view: 'editor', chapterId }), [openTarget]);

  const guide = useDemoGuide(activeView === 'editor' && !target.chapterId);
  const { complete: completeStep } = guide;
  useFocusIfLost(guide.open, () => (guide.open
    // Часть кнопок полосы скрыта: какая видна, зависит от ширины экрана.
    ? [...document.querySelectorAll<HTMLElement>('.demo-guide button')].find((b) => b.getClientRects().length > 0) ?? null
    : document.querySelector<HTMLElement>('.demo-banner__guide')));
  // Первый шаг: имя в тексте подсвечено и стоит на виду, пока на него не нажали.
  // Объект, а не строка: повторное нажатие на подсказку снова подводит к имени.
  const [spot, setSpot] = useState<{ byKeyboard: boolean } | null>(null);
  const characterOpened = useCallback(() => {
    setSpot(null);
    completeStep('character');
    trackDemoAction();
    trackDemoFeature('character');
  }, [completeStep]);
  // Первый показ — точка входа, каждая смена раздела после него — уже действие посетителя.
  const entered = useRef<DemoTarget | null>(null);
  useEffect(() => {
    if (entered.current && entered.current !== target) trackDemoAction();
    startDemoVisit(target);
    entered.current = target;
    featuresOf(target).forEach(trackDemoFeature);
    if (target.relationId === INEY_AND_LETO) completeStep('relations');
    if (target.locId === KORNA) completeStep('map');
  }, [target, completeStep]);
  // Пройденное до этого посещения событием не считается.
  const doneBefore = useRef(guide.done);
  useEffect(() => {
    const fresh = guide.done.filter((step) => !doneBefore.current.includes(step));
    fresh.forEach(trackDemoGuideStep);
    if (fresh.length && guide.finished) trackDemoGuide('complete');
  }, [guide.done, guide.finished]);

  // Только первая глава: в остальных подсветились бы и другие герои.
  const spotOn = spot !== null && activeView === 'editor' && !target.chapterId;
  const openSectionRef = useRef<(path: string) => void>(() => {});
  useEffect(() => {
    if (!spotOn) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      const name = document.querySelector(`.demo-shell .tiptap [data-char-id="${INEY}"]`);
      if (!name && ++tries < 30) return; // редактор ещё открывается
      window.clearInterval(timer);
      name?.scrollIntoView({ block: 'center' });
      if (!spot?.byKeyboard) return;
      // На имя в тексте с клавиатуры не нажать: то же досье открывает герой в списке справа.
      const member = document.querySelector<HTMLElement>(`[data-member-id="${INEY}"]`);
      if (member) { member.focus(); return; }
      // Списка рядом с текстом нет (узкий экран, панель скрыта): открываем само досье, и только один раз.
      setSpot(null);
      openSectionRef.current(`/books/${DEMO_BOOK_ID}/characters?char=${INEY}`);
    }, 100);
    return () => window.clearInterval(timer);
  }, [spotOn, spot]);
  const runStep = (step: GuideStep, byKeyboard: boolean) => {
    trackDemoGuide('start');
    setSpot(step === 'character' ? { byKeyboard } : null);
    if (step === 'character') openTarget({ view: 'editor' });
    else if (step === 'map') openTarget({ view: 'map' });
    // С третьей главы: здесь отношения меняются в первый раз.
    else openTarget({ view: 'characters', charId: INEY, tab: 'relationships', relationId: INEY_AND_LETO, at: demoChapterId(3) });
  };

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
      setChapters((prev) => [...prev, demoChapter(id, { title: `Глава ${prev.length + 1}`, position: prev.length })]);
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
      if (id === activeId && activeView === 'editor') openTarget({ view: 'editor', chapterId: next[0]?.id }, true);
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
    // Нажатие на имя в тексте показывает карточку героя.
    if ((e.target as HTMLElement).closest('.tiptap [data-char-id]')) characterOpened();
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
      if (next.view === 'characters' && next.tab === 'info') completeStep('character');
      keepMenuFocus.current = false;
      openTarget(next);
      return;
    }
    blockedElement.current = document.activeElement as HTMLElement | null;
    setSection(closedSection(path ?? ''));
    setShowSectionAccess(true);
  }, [bookLink, openTarget, completeStep]);
  useEffect(() => { openSectionRef.current = openSection; }, [openSection]);

  const noteActions = useMemo<DemoNoteActions>(() => ({
    add: ({ kind, text, label, chapterId }) => {
      const now = new Date().toISOString();
      const note = {
        ...demoNote(crypto.randomUUID(), { kind, text, chapter_id: chapterId ?? null, custom_label: label ?? null, position: 0 }),
        created_at: now, updated_at: now, // у учебных заметок дата своя
      };
      setNotes((prev) => [note, ...prev]);
      trackDemoAction();
      return note;
    },
    update: (id, { kind, text, label }) => {
      const next = (n: Note): Note => ({ ...n, kind, text, custom_label: label ?? null });
      setNotes((prev) => prev.map((n) => (n.id === id ? next(n) : n)));
      const note = notes.find((n) => n.id === id);
      return note && next(note);
    },
    remove: (id) => setNotes((prev) => prev.filter((n) => n.id !== id)),
  }), [notes]);

  // Состав главы считается по текущему тексту: стёрли имя — героя в панели нет.
  const cast = useMemo<DemoCast>(() => ({
    characters: DEMO_CHARACTERS,
    relationships: DEMO_RELATIONSHIPS,
    relationshipEvents: DEMO_RELATIONSHIP_EVENTS,
    chapters,
    locations: DEMO_LOCATIONS,
    notes,
    noteActions,
    timelineEvents: DEMO_TIMELINE,
    articles: DEMO_ARTICLES,
    membersOf: (chapterId) => demoMembers(DEMO_CHARACTERS, contentMap[chapterId] ?? ''),
    textOf: (chapterId) => contentMap[chapterId] ?? '',
    onCharacterOpen: characterOpened,
    openSection,
  }), [chapters, contentMap, notes, noteActions, characterOpened, openSection]);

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

  // Рядом с разделами то же меню, что и у редактора, но главы там только открываются.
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

  // Вебвизор не видит того, что посетитель набрал: сюда вставляют отрывки своих рукописей. Открыты ему только
  // разделы без полей ввода и пока ничего не изменено: набранное попадает и в них (названия глав, «Где встречается»).
  const recordable = !['editor', 'structure', 'encyclopedia'].includes(activeView)
    && chapters === DEMO_CHAPTERS && contentMap === DEMO_CONTENT && notes === DEMO_NOTES;
  const outlineChanged = activeView === 'structure' && !sameOutline(chapters, restoredChapters(chapters));

  return (
    <div
      className="as demo-shell"
      onClickCapture={handleCaptureClick}
      onInputCapture={trackDemoAction}
      data-spot={spotOn || undefined}
    >
      <DemoBanner onOpenGuide={guide.open ? undefined : () => guide.setOpen(true)} />
      {isMobile && <DemoNav active={activeView} lastChapterId={lastChapterId.current} />}
      {guide.open && (
        <DemoGuide
          done={guide.done}
          onStep={runStep}
          onClose={() => {
            if (!guide.finished) trackDemoGuide('dismiss');
            guide.setOpen(false);
          }}
        />
      )}
      <div className={recordable ? undefined : 'ym-hide-content ym-disable-keys'} style={{ flex: 1, minHeight: 0, display: 'flex' }}>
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
              // Та же «Иней Ворон», что в подсказке, только кнопкой в этом разделе.
              onCharacterPress={(id) => { if (id === INEY) completeStep('character'); }}
              onOpenChapter={openChapterFromWorld}
            />
          ) : activeView === 'map' ? (
            <DemoMapView
              locations={DEMO_LOCATIONS}
              connections={DEMO_CONNECTIONS}
              chaptersByLocation={chaptersByLocation}
              target={target}
              onOpen={openTarget}
              onOpenChapter={openChapterFromWorld}
            />
          ) : activeView === 'timeline' ? (
            <DemoTimelineView events={DEMO_TIMELINE} chapters={chapters} people={DEMO_CHARACTERS} places={DEMO_LOCATIONS} />
          ) : activeView === 'encyclopedia' ? (
            <DemoEncyclopediaView articles={DEMO_ARTICLES} target={target} onOpen={openTarget} />
          ) : activeView === 'structure' ? (
            <DemoStructureView
              chapters={chapters}
              onReorder={(next) => { trackDemoAction(); setChapters(next); }}
              onStatusChange={chapterActions.onStatusChange!}
              onSynopsisChange={(id, synopsis) => setChapters((prev) => prev.map((c) => (c.id === id ? { ...c, synopsis } : c)))}
              onDeleteChapter={chapterActions.onDeleteChapter!}
              onReset={outlineChanged ? () => setChapters(restoredChapters) : undefined}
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
          <button type="button" className="btn btn--ghost" onClick={closeSectionAccess}>Продолжить в демо</button>
          <OwnBookLinks place="closed_section" />
        </div>
      </Dialog>
    </div>
  );
}
