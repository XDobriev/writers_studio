// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  owner: 'u1',
  title: 'Капитанская дочка',
  texts: { data: undefined, error: null, isFetching: false } as { data: unknown; error: unknown; isFetching: boolean },
  cast: [] as { id: string; name: string; aliases: string[] }[],
}));
const spies = vi.hoisted(() => ({ create: vi.fn(), sync: vi.fn(), goal: vi.fn() }));

const book = () => ({ id: 'b1', user_id: state.owner, title: state.title, is_sample: false, words: 5000, imported_words: 5000 });
vi.mock('../lib/supabase', () => ({ supabase: {}, storagePathFromPublicUrl: vi.fn() }));
vi.mock('../lib/auth', async (original) => ({ ...(await original<typeof import('../lib/auth')>()), useAuth: () => ({ user: { id: 'u1' }, isOfflineSession: false }) }));
vi.mock('../lib/queries', async (original) => ({
  ...(await original<typeof import('../lib/queries')>()),
  useBook: () => ({ data: book(), error: null }),
  useProfile: () => ({ data: state.profile }),
  useBookOwnerIsPaid: () => ({ data: undefined }),
  useAllCharacters: () => ({ data: state.cast, error: null, hasNextPage: false }),
}));
vi.mock('../lib/useLocationChapters', () => ({ useChapterTextEntries: () => state.texts }));
vi.mock('../lib/characters', () => ({ createCharacter: spies.create }));
vi.mock('../lib/crossrefs', () => ({ syncNewCharacters: spies.sync }));
vi.mock('../lib/analytics', () => ({ trackGoal: spies.goal }));
vi.mock('../components/UpgradeModal', () => ({ UpgradeModal: () => <div>ОКНО ТАРИФОВ</div> }));

import FoundHeroes from './FoundHeroes';

const DAY = 86_400_000;
const free = { plan: 'free', trial_used: true, trial_started_at: null, trial_ends_at: null, plan_expires_at: null };
const pro = { ...free, plan: 'pro', plan_expires_at: new Date(Date.now() + 90 * DAY).toISOString() };
const fresh = { ...free, trial_used: false };
const trial = { ...free, trial_started_at: new Date().toISOString(), trial_ends_at: new Date(Date.now() + 7 * DAY).toISOString() };

// Пять имён, каждое в обеих главах, чем раньше в списке — тем чаще; Оренбург — место.
const NAMES = ['Швабрин', 'Савельич', 'Зурин', 'Герасим', 'Максим'];
const chapterText = NAMES.map((n, i) => `Тогда ${n} сказал слово. `.repeat(8 - i)).join('') + 'Он жил в Оренбурге. Крепость Оренбург далеко. Письмо из Оренбурга пришло. ';
const entries = [
  { id: 'c2', title: 'Вожатый', position: 1, text: chapterText },
  { id: 'c1', title: 'Сержант', position: 0, text: chapterText },
];

let root: Root;
let host: HTMLElement;
let at = { path: '', type: '' };
function Where() {
  const { pathname, search } = useLocation();
  at = { path: pathname + search, type: useNavigationType() };
  return null;
}
const tree = () => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={['/books', '/books/b1/found-heroes']}>
      <Where />
      <Routes>
        <Route path="/books/:id/found-heroes" element={<FoundHeroes />} />
        <Route path="*" element={<p>другая страница</p>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>
);
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });
async function mount() {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(tree()));
  await settle();
}
const button = (label: string) => {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label);
  if (!found) throw new Error(`нет кнопки «${label}»: ${host.textContent}`);
  return found;
};
const click = async (label: string) => { await act(async () => { button(label).click(); }); await settle(); };
const box = (name: string) => host.querySelector<HTMLInputElement>(`#hero-${name.toLowerCase()}`)!;
const tick = async (name: string) => { await act(async () => { box(name).click(); }); };
const checked = () => NAMES.filter((n) => box(n)?.checked);
const choose = async (el: HTMLSelectElement, value: string) => {
  await act(async () => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });
};
const chapterSelect = () => host.querySelector<HTMLSelectElement>('.fh-chapter select');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  state.profile = pro;
  state.owner = 'u1';
  state.title = 'Капитанская дочка';
  state.cast = [];
  state.texts = { data: entries, error: null, isFetching: false };
  spies.create.mockReset().mockImplementation((_b: string, _u: string, patch: { id: string }) => Promise.resolve(patch));
  spies.sync.mockReset().mockResolvedValue(undefined);
  spies.goal.mockReset();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

describe('что видно', () => {
  it('главы, имена и места; без нажатия ничего не создаётся', async () => {
    await mount();
    expect(host.textContent).toContain('«Капитанская дочка» теперь в студии');
    expect(host.textContent).toContain('2 главы');
    expect(checked()).toEqual(NAMES);
    expect(host.querySelector('.fh-places')?.textContent).toContain('Оренбург');
    expect(host.querySelector('.fh-list')?.textContent).not.toContain('Оренбург');
    expect(spies.create).not.toHaveBeenCalled();
  });

  it.each([
    ['Клятва смотрителей маяка в ночь равноденствия: роман о море и людях порта', '«Клятва смотрителей маяка в ночь равноденствия…» теперь в студии'], // без «:» перед многоточием
    ['Осколки неба над старым портовым городом: книга первая, исправленная', '«Осколки неба над старым портовым городом: книга…» теперь в студии'],
    ['Б'.repeat(120), `«${'Б'.repeat(50)}…» теперь в студии`],
    ['Повесть о том, как поссорились два старых капитана', '«Повесть о том, как поссорились два старых капитана» теперь в студии'], // ровно 50 знаков
  ])('длинное название в заголовке короче, а «теперь в студии» на месте: %s', async (title, heading) => {
    state.title = title;
    await mount();
    expect(host.querySelector('h1')!.textContent).toBe(heading);
  });

  it('уже заведённый герой не предлагается', async () => {
    state.cast = [{ id: 'x', name: 'Алексей Швабрин', aliases: [] }];
    await mount();
    expect(box('Швабрин')).toBeNull();
    expect(box('Зурин')).toBeTruthy();
  });

  it('связь вернулась и тексты перечитываются: список и отметки на месте, даже если глав стало меньше', async () => {
    await mount();
    await tick('Швабрин');
    state.texts = { data: entries, error: null, isFetching: true };
    act(() => root.render(tree()));
    expect(checked()).toEqual(['Савельич', 'Зурин', 'Герасим', 'Максим']);
    state.texts = { data: [entries[1]], error: null, isFetching: false };
    act(() => root.render(tree()));
    await settle();
    expect(checked()).toEqual(['Савельич', 'Зурин', 'Герасим', 'Максим']);
    expect(host.textContent).toContain('2 главы');
  });

  it('соавтора переводит в обзор книги', async () => {
    state.owner = 'someone';
    await mount();
    expect(at.path).toBe('/books/b1');
  });

  it('тексты не загрузились: повтор и вход в книгу', async () => {
    state.texts = { data: undefined, error: new Error('сбой'), isFetching: false };
    await mount();
    expect(button('Повторить')).toBeTruthy();
    expect(host.querySelector('a[href="/books/b1/editor"]')?.textContent).toContain('Открыть книгу');
  });
});

describe('добавление', () => {
  it('создаёт отмеченных, открывает первую главу вместо этого экрана', async () => {
    await mount();
    for (const n of ['Зурин', 'Герасим', 'Максим']) await tick(n);
    await click('Добавить 2 героев');
    expect(spies.create.mock.calls.map(([, , p]) => [p.name, p.role, p.position])).toEqual([['Швабрин', 'secondary', 0], ['Савельич', 'secondary', 1]]);
    expect(at).toEqual({ path: '/books/b1/editor?chapter=c1', type: 'REPLACE' });
    expect(spies.sync).toHaveBeenCalledWith('b1', spies.create.mock.calls.map(([, , p]) => p.id));
    expect(spies.goal.mock.calls).toEqual([['import_heroes_add']]);
  });

  it('без героев: ничего не создано, открыта последняя глава по выбору', async () => {
    await mount();
    await choose(chapterSelect()!, 'last');
    await click('Без героев');
    expect(spies.create).not.toHaveBeenCalled();
    expect(spies.sync).not.toHaveBeenCalled();
    expect(at.path).toBe('/books/b1/editor?chapter=c2');
    expect(spies.goal.mock.calls).toEqual([['import_heroes_skip']]);
  });

  it('сбой на втором: сказано, сколько добавлено, повтор создаёт только остальных с прежним id', async () => {
    spies.create.mockImplementationOnce((_b, _u, p) => Promise.resolve(p)).mockRejectedValueOnce(new Error('сбой'));
    await mount();
    for (const n of ['Зурин', 'Герасим', 'Максим']) await tick(n);
    await click('Добавить 2 героев');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Добавили 1 из 2.');
    expect(box('Швабрин')).toBeNull();
    await click('Добавить 1 героя');
    const [first, failed, again] = spies.create.mock.calls.map(([, , p]) => p);
    expect(again).toMatchObject({ id: failed.id, name: 'Савельич', position: 1 });
    expect(spies.sync).toHaveBeenCalledWith('b1', [first.id, again.id]);
    expect(at.path).toContain('/editor');
  });

  it('пока добавляются, список не поменять: сбой не отменит правку автора', async () => {
    let fail = () => {};
    spies.create.mockImplementation(() => new Promise((_ok, no) => { fail = () => no(new Error('сбой')); }));
    await mount();
    await click('Максим: кто это?');
    await click('Добавить 5 героев');
    expect(button('Зурин: кто это?').disabled).toBe(true);
    expect(host.querySelector('.fh-fix')).toBeNull();
    await act(async () => fail());
    expect(button('Зурин: кто это?').disabled).toBe(false);
  });

  it('отказ по тарифу предлагает Pro', async () => {
    spies.create.mockRejectedValue(Object.assign(new Error('plan_limit'), { code: 'P0001' }));
    await mount();
    await click('Добавить 5 героев');
    await click('Посмотреть Pro');
    expect(host.textContent).toContain('ОКНО ТАРИФОВ');
  });

  it('ушли со страницы во время добавления: назад в книгу не перебрасывает, связи посчитаны', async () => {
    let finish = () => {};
    spies.create.mockImplementation((_b, _u, p) => new Promise((ok) => { finish = () => ok(p); }));
    await mount();
    for (const n of NAMES.slice(1)) await tick(n);
    await click('Добавить 1 героя');
    act(() => root.render(<p>другая</p>));
    at = { path: 'ушли', type: '' };
    await act(async () => finish());
    expect(at.path).toBe('ушли');
    expect(spies.sync).toHaveBeenCalledTimes(1);
  });
});

describe('тариф', () => {
  it('бесплатный: отмечены трое, остальные недоступны; сняли одного — чужая отметка не появляется', async () => {
    state.profile = free;
    await mount();
    expect(checked()).toEqual(['Швабрин', 'Савельич', 'Зурин']);
    expect(box('Герасим').disabled).toBe(true);
    await tick('Савельич');
    expect(checked()).toEqual(['Швабрин', 'Зурин']);
    expect(box('Герасим').disabled).toBe(false);
  });

  it('бесплатный с одним героем в книге: мест осталось два', async () => {
    state.profile = free;
    state.cast = [{ id: 'x', name: 'Пугачев', aliases: [] }];
    await mount();
    expect(checked()).toEqual(['Швабрин', 'Савельич']);
  });

  it('проба ещё включается: лимита нет; за 5 секунд не включилась — лимит действует', async () => {
    state.profile = fresh;
    await mount();
    expect(checked()).toHaveLength(5);
    expect(host.textContent).not.toContain('бесплатном тарифе');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(checked()).toHaveLength(3);
    expect(host.textContent).toContain('На бесплатном тарифе в книге 3 героя');
  });

  it('проба включилась после выбора: выбор автора прежний', async () => {
    state.profile = fresh;
    await mount();
    await tick('Швабрин');
    state.profile = trial;
    act(() => root.render(tree()));
    await settle();
    expect(checked()).toEqual(['Савельич', 'Зурин', 'Герасим', 'Максим']);
    expect(host.textContent).toContain('у вас бесплатный Pro');
  });
});

describe('уточнение', () => {
  it('объединение: одно имя, второе — «другое имя»; фокус на оставшемся', async () => {
    await mount();
    await click('Максим: кто это?');
    await choose(host.querySelector<HTMLSelectElement>('.fh-fix select')!, 'зурин');
    expect(box('Максим')).toBeNull();
    expect(document.activeElement?.id).toBe('hero-зурин-who');
    await click('Добавить 4 героев');
    expect(spies.create.mock.calls.map(([, , p]) => [p.name, p.aliases])).toContainEqual(['Зурин', ['Максим']]);
  });

  it('«Это не герой» убирает строку и переводит фокус на соседа', async () => {
    await mount();
    await click('Савельич: кто это?');
    expect(host.querySelector('.fh-quote mark')?.textContent).toBe('Савельич');
    await click('Это не герой');
    expect(box('Савельич')).toBeNull();
    expect(document.activeElement?.id).toBe('hero-зурин-who');
  });

  it('место можно вернуть в герои', async () => {
    await mount();
    await click('Оренбург: это герой');
    expect(box('Оренбург').checked).toBe(true);
    expect(host.querySelector('.fh-places')).toBeNull();
  });
});

describe('один человек под разными именами', () => {
  const say = (name: string, n: number) => `Тогда ${name} сказал слово. `.repeat(n);
  const text = `${say('Гринев', 6)}${say('Петруша', 4)}${say('Петр', 5)}Вот Петр Гринев пришел. ${say('Савельич', 3)}`;
  const heading = () => host.querySelector('#fh-same')?.textContent;
  beforeEach(() => { state.texts = { data: [{ id: 'c1', title: 'Сержант', position: 0, text }], error: null, isFetching: false }; });

  it('спрашивает по одному; «Один человек» складывает карточки, следующий вопрос уже об объединённом', async () => {
    await mount();
    expect(heading()).toBe('«Гринев» и «Петр» — один человек?');
    expect(host.querySelector('.fh-same mark')?.textContent).toBe('Петр Гринев');
    expect(host.textContent).toContain('Ещё вопросов: 1');
    expect(box('Петр')).not.toBeNull();

    await click('Один человек');
    expect(box('Петр')).toBeNull();
    // «Петр Гринев» — одно упоминание, а не два: 7 + 6 − 1.
    expect(host.querySelector('.fh-item')?.textContent).toContain('12 упоминаний');
    expect(heading()).toBe('«Гринев» и «Петруша» — один человек?');
    expect(document.activeElement?.id).toBe('fh-same');

    await click('Один человек');
    expect(heading()).toBeUndefined();
    expect(document.activeElement?.id).toBe('fh-heroes');
    await click('Добавить 2 героев');
    expect(spies.create.mock.calls.map(([, , p]) => [p.name, p.aliases])).toEqual([['Гринев', ['Петр', 'Петруша']], ['Савельич', []]]);
  });

  it('«Разные люди»: карточки остаются, вопрос не повторяется', async () => {
    await mount();
    await click('Разные люди');
    expect(heading()).toBe('«Петр» и «Петруша» — один человек?');
    await click('Разные люди');
    expect(heading()).toBeUndefined();
    expect(['Гринев', 'Петр', 'Петруша', 'Савельич'].every((n) => box(n))).toBe(true);
  });

  it('на вопрос можно не отвечать: ничего не объединяется', async () => {
    await mount();
    await click('Добавить 4 героев');
    expect(spies.create).toHaveBeenCalledTimes(4);
  });
});

describe('имён нет или глава одна', () => {
  it('говорит прямо и открывает книгу на выбранной главе', async () => {
    state.texts.data = entries.map((e) => ({ ...e, text: 'Шёл дождь.' }));
    await mount();
    expect(host.textContent).toContain('не нашлось');
    await choose(chapterSelect()!, 'last');
    await click('Открыть книгу');
    expect(at.path).toBe('/books/b1/editor?chapter=c2');
  });

  it('в книге из одной главы выбора главы нет', async () => {
    state.texts.data = [entries[1]];
    await mount();
    expect(chapterSelect()).toBeNull();
    await click('Без героев');
    expect(at.path).toBe('/books/b1/editor?chapter=c1');
  });
});
