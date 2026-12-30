// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useContext } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const trackGoal = vi.hoisted(() => vi.fn((_name: string, _params?: unknown) => true));
vi.mock('../lib/supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn() }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: null, session: null, loading: false, signOut: vi.fn() }) }));
vi.mock('../lib/analytics', async (original) => ({ ...(await original<typeof import('../lib/analytics')>()), trackGoal }));
// Вместо рукописи — имя героя и заметка: проверяем демо, а не редактор.
vi.mock('../components/EditorHybrid', async () => {
  const { DemoCastContext } = await import('../lib/demoCast');
  const { DEMO_BOOK_ID, DEMO_CHARACTERS } = await import('../lib/demoBook');
  const { Link } = await import('react-router-dom');
  return {
    EditorHybrid: ({ activeChapter }: { activeChapter: { id: string; title: string } }) => {
      const cast = useContext(DemoCastContext)!;
      return (
        <div>
          <h1>{activeChapter.title}</h1>
          <div className="tiptap" tabIndex={-1}><span data-char-id={DEMO_CHARACTERS[0].id}>Иней Ворон</span></div>
          <button id="add-note" onClick={() => cast.noteActions.add({ kind: 'note', text: 'Моя заметка', chapterId: activeChapter.id } as never)}>+</button>
          <nav><Link to={`/books/${DEMO_BOOK_ID}/timeline`}>Хронология</Link><Link to={`/books/${DEMO_BOOK_ID}/notes`}>Заметки</Link></nav>
          <ul>{cast.notes.map((n) => <li key={n.id}>{n.text} {n.created_at.slice(0, 10)}</li>)}</ul>
        </div>
      );
    },
  };
});
// Перетаскивание проверяет e2e: здесь нужен только новый порядок глав.
vi.mock('../components/DemoBookViews', async (original) => ({
  ...(await original<typeof import('../components/DemoBookViews')>()),
  DemoStructureView: ({ chapters, onReorder }: { chapters: unknown[]; onReorder: (next: unknown[]) => void }) => (
    <button id="reverse" onClick={() => onReorder([...chapters].reverse())}>Порядок</button>
  ),
}));

import Demo from './Demo';

// События уходят раз за загрузку страницы: каждое проверяем в одном тесте.
let root: Root;
let host: HTMLDivElement;
let router: ReturnType<typeof createMemoryRouter>;

async function open(path = '/demo') {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  router = createMemoryRouter([
    { path: '/demo', element: <Demo /> }, { path: '*', element: <p>другая страница</p> },
  ], { initialEntries: [path] });
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient()}><RouterProvider router={router} /></QueryClientProvider>);
  });
}
async function close() {
  await act(async () => root.unmount());
  host.remove();
}
const $ = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T & HTMLElement>(sel);
const click = (el: HTMLElement | null) => act(async () => { el!.click(); });
/** Разделы грузятся лениво: ждём экран. */
const eventually = (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check(); }, { timeout: 8000 });
const count = () => $('.demo-guide__count')?.textContent;
const goals = () => trackGoal.mock.calls.map(([name]) => name);

beforeEach(() => {
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  localStorage.clear();
  sessionStorage.clear();
  trackGoal.mockClear();
});
afterEach(async () => { await close(); });

describe('знакомство с демо', () => {
  it('открывается на обычном демо, засчитывает само действие и помнит его', async () => {
    await open();
    expect(count()).toBe('0 из 3');
    await click($('.tiptap [data-char-id]'));
    expect(count()).toBe('1 из 3');
    expect(goals()).toEqual(expect.arrayContaining(['demo_first_interaction', 'demo_character_open', 'demo_onboarding_step']));
    await close();
    await open();
    expect(count()).toBe('1 из 3');
  });

  it('место на карте засчитано, когда выбрано самостоятельно; другое место — нет', async () => {
    await open();
    await act(() => router.navigate('/demo?view=map&loc=tereya'));
    await eventually(() => expect(goals()).toContain('demo_location_open'));
    expect(count()).toBe('0 из 3');
    await act(() => router.navigate('/demo?view=map&loc=korna'));
    await eventually(() => expect(count()).toBe('1 из 3'));
  });

  it('шаг засчитан только за своё действие: вкладка, глава и чужая пара его не закрывают', async () => {
    sessionStorage.setItem('demo_guide_visit', 'open');
    await open('/demo?view=characters&char=iney');
    await eventually(() => expect($('#demo-char-tab-relationships')).not.toBeNull());
    await click($('#demo-char-tab-relationships'));
    await act(() => router.navigate('/demo?view=characters&char=iney&pair=sten'));
    expect(count()).toBe('0 из 3');
    await click([...host.querySelectorAll<HTMLElement>('nav button, [role="navigation"] button')].find((b) => b.textContent?.includes('Иней Ворон'))!);
    expect(count()).toBe('1 из 3');
  });

  it('с клавиатуры без списка героев открывает карточку, а возврат к тексту остаётся в тексте', async () => {
    await open();
    await click($('.demo-guide__step')); // click() без счётчика, как Enter
    await eventually(() => expect(router.state.location.search).toBe('?view=characters&char=iney'));
    expect(count()).toBe('1 из 3');
    await act(() => router.navigate(-1));
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(router.state.location.search).toBe('');
    expect($('.tiptap')).not.toBeNull();
  });

  it('после трёх шагов предлагает свою книгу двумя путями', async () => {
    localStorage.setItem('demo_guide_done', '["character","map"]');
    sessionStorage.setItem('demo_guide_visit', 'open');
    await open();
    await act(() => router.navigate('/demo?view=characters&char=iney&pair=leto&at=3'));
    await eventually(() => expect(count()).toBe('3 из 3'));
    expect([...host.querySelectorAll('.demo-guide a')].map((a) => a.getAttribute('href'))).toEqual(['/import-docx', '/login?tab=signup']);
    expect(goals().filter((g) => g === 'demo_onboarding_complete')).toHaveLength(1);
  });

  it('закрытое больше не открывается само, но открывается кнопкой в шапке', async () => {
    await open();
    await click($('.demo-guide__close'));
    expect($('.demo-guide')).toBeNull();
    expect(goals()).toContain('demo_onboarding_dismiss');
    await close();
    sessionStorage.clear(); // новый визит
    await open();
    expect($('.demo-guide')).toBeNull();
    await click($('.demo-banner__guide'));
    expect($('.demo-guide')).not.toBeNull();
  });

  it('кто пришёл по ссылке на раздел, сразу видит раздел', async () => {
    await open('/demo?view=map&loc=korna&utm_source=dzen');
    await eventually(() => expect($('.demo-banner__guide')).not.toBeNull());
    expect($('.demo-guide')).toBeNull();
  });

  it('повреждённая запись в браузере не мешает открыть демо', async () => {
    localStorage.setItem('demo_guide_done', '{oops');
    await open();
    expect(count()).toBe('0 из 3');
  });
});

describe('адрес и данные демо', () => {
  it('незнакомые параметры открывают обычное демо, метки остаются при переходах', async () => {
    await open('/demo?view=billing&chapter=99&utm_source=vk');
    expect($('h1')?.textContent).toBe('Город, которого нет');
    await click($('nav a[href$="/timeline"]'));
    await eventually(() => expect(host.textContent).toContain('В своей книге вы записываете'));
    expect(router.state.location.search).toBe('?utm_source=vk&view=timeline');
    await act(() => router.navigate(-1));
    await eventually(() => expect($('.tiptap')).not.toBeNull());
  });

  it('первая глава открывается и после перестановки', async () => {
    await open('/demo?view=structure');
    await eventually(() => expect($('#reverse')).not.toBeNull());
    await click($('#reverse'));
    await act(() => router.navigate('/demo'));
    await eventually(() => expect($('h1')?.textContent).toBe('Город, которого нет'));
  });

  it('два раздела нажаты подряд, пока первый ещё рисуется, — открыт второй', async () => {
    await open('/demo?view=timeline');
    const link = (name: string) => [...host.querySelectorAll('a')].find((a) => a.textContent?.includes(name))!;
    await eventually(() => expect(link('Манускрипт')).toBeTruthy());
    await act(async () => { link('Манускрипт').click(); link('Хронология').click(); });
    expect(router.state.location.search).toBe('?view=timeline');
    expect($('main')).not.toBeNull();
  });

  it('смена момента истории не добавляет шаг «Назад» и переживает вкладку «Профиль»', async () => {
    await open('/demo?view=timeline');
    await act(() => router.navigate('/demo?view=characters&char=iney&pair=leto&at=3'));
    await eventually(() => expect($('#rel-moment-trigger')).not.toBeNull());
    await click($('#rel-moment-trigger'));
    await click([...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes('Снег и колокол'))!);
    expect(router.state.location.search).toContain('at=6');
    await click($('#demo-char-tab-info'));
    await click($('#demo-char-tab-relationships'));
    expect(router.state.location.search).toContain('at=6');
    await act(() => router.navigate(-3));
    expect(router.state.location.search).toBe('?view=timeline');
  });

  it('карта следует за адресом: «Назад» и «Вперёд» меняют выбранное место', async () => {
    const card = () => host.querySelector('[data-loc-list-id][aria-pressed="true"], [data-loc-list-id][aria-current]')?.textContent ?? '';
    await open('/demo?view=map&loc=korna');
    await eventually(() => expect(card()).toContain('Корна'));
    await act(() => router.navigate('/demo?view=map&loc=tereya'));
    expect(card()).toContain('Терея');
    await act(() => router.navigate(-1));
    expect(card()).toContain('Корна');
    expect(router.state.location.search).toBe('?view=map&loc=korna');
    await act(() => router.navigate('/demo?view=map'));
    expect(card()).toBe('');
    expect(router.state.location.search).toBe('?view=map');
  });

  it('заметка посетителя появляется в списке и живёт только в памяти страницы', async () => {
    await open();
    await click($('#add-note'));
    expect($('ul')?.textContent).toContain(`Моя заметка ${new Date().toISOString().slice(0, 10)}`);
    await close();
    await open();
    expect($('ul')?.textContent).not.toContain('Моя заметка');
  });

  it('набранное не попадает в запись Вебвизора: ни в редакторе, ни в разделах после правки', async () => {
    const hidden = () => $('main, .tiptap')!.closest('.ym-hide-content.ym-disable-keys') !== null;
    await open();
    expect(hidden()).toBe(true);
    await act(() => router.navigate('/demo?view=timeline'));
    await eventually(() => expect($('main')).not.toBeNull());
    expect(hidden()).toBe(false); // текст учебной книги скрывать незачем
    await act(() => router.navigate('/demo'));
    await eventually(() => expect($('#add-note')).not.toBeNull());
    await click($('#add-note'));
    await act(() => router.navigate('/demo?view=timeline'));
    await eventually(() => expect($('main')).not.toBeNull());
    expect(hidden()).toBe(true);
  });

  it('раздел, где есть куда печатать, закрыт от Вебвизора и до правок', async () => {
    const typing = 'textarea, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="range"])';
    for (const view of ['characters', 'characters&char=iney&pair=leto', 'map&loc=korna', 'timeline', 'encyclopedia']) {
      await open(`/demo?view=${view}`);
      await eventually(() => expect($('main')).not.toBeNull());
      for (const field of host.querySelectorAll(typing)) expect(field.closest('.ym-hide-content.ym-disable-keys'), view).not.toBeNull();
      if (view === 'encyclopedia') expect($(typing)).not.toBeNull(); // поиск по статьям
      await close();
    }
    await open();
  });

  it('закрытый раздел объясняет себя и не уводит со страницы', async () => {
    await open();
    await click($('nav a[href$="/notes"]'));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('после бесплатной регистрации');
    expect(router.state.location.pathname).toBe('/demo');
  });
});
