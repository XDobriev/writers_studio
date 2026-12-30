// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../lib/supabase', () => ({ supabase: { rpc, from: vi.fn() } }));

const { TrashDialog } = await import('./TrashDialog');

const rows = [
  {
    id: 't1',
    chapter_id: 'c1',
    title: 'Пропавшая глава',
    words: 41,
    deleted_at: new Date().toISOString(),
    prev_chapter_id: 'c0',
    next_chapter_id: 'c2',
  },
];

const defaultChapters = [
  { id: 'c0', title: 'Глава 1' },
  { id: 'c2', title: 'Эпилог' },
];

function answer(overrides: Partial<Record<string, unknown>> = {}) {
  rpc.mockImplementation((name: string) => Promise.resolve(
    (overrides[name] as object | undefined)
      ?? { data: name === 'list_deleted_chapters' ? rows : 'c1', error: null },
  ));
}

let root: Root | null = null;

interface OpenProps {
  open?: boolean;
  canPurge?: boolean;
  chapters?: readonly { id: string; title: string }[] | null;
  chaptersError?: boolean;
}

async function mount(initial: OpenProps = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const current: Required<OpenProps> = {
    open: initial.open ?? true,
    canPurge: initial.canPurge ?? true,
    chapters: initial.chapters === undefined ? defaultChapters : initial.chapters,
    chaptersError: initial.chaptersError ?? false,
  };
  const render = async (patch: OpenProps = {}) => {
    Object.assign(current, patch);
    await act(async () => {
      root!.render(createElement(QueryClientProvider, { client },
        createElement(TrashDialog, {
          bookId: 'b1',
          open: current.open,
          onClose: () => {},
          canPurge: current.canPurge,
          chapters: current.chapters ?? undefined,
          chaptersError: current.chaptersError,
        })));
    });
  };
  await render();
  return { client, render };
}

async function open(
  canPurge = true,
  chapters: readonly { id: string; title: string }[] | null = defaultChapters,
  chaptersError = false,
) {
  return mount({ canPurge, chapters, chaptersError });
}

const selectOption = async (value: string) => {
  const select = document.querySelector('select') as HTMLSelectElement;
  expect(select).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return select;
};

const text = () => document.body.textContent ?? '';
const button = (name: string) => [...document.querySelectorAll('button')]
  .find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
const click = async (name: string) => {
  await vi.waitFor(() => expect(button(name), name).toBeTruthy());
  await act(async () => { button(name)!.click(); });
};
// Первый тест файла на загруженной машине не укладывается в секунду по умолчанию.
const shows = (expected: string | RegExp) => vi.waitFor(async () => {
  await act(async () => {});
  if (typeof expected === 'string') expect(text()).toContain(expected);
  else expect(text()).toMatch(expected);
}, { timeout: 4000 });

const calls = (name: string) => rpc.mock.calls.filter(([n]) => n === name);

beforeEach(() => { rpc.mockReset(); answer(); });
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('TrashDialog', () => {
  it('показывает удалённую главу: название, объём и когда удалена', async () => {
    await open();
    await shows('Пропавшая глава');
    await shows(/41 слово · удалена сегодня в/);
  });

  it('пустая корзина', async () => {
    answer({ list_deleted_chapters: { data: [], error: null } });
    await open();
    await shows('Корзина пуста.');
  });

  it('«Вернуть» при живых соседях возвращает главу на прежнее место без вопроса', async () => {
    await open();
    await click('Вернуть главу «Пропавшая глава»');
    expect(calls('restore_deleted_chapter')).toEqual([['restore_deleted_chapter', { p_id: 't1', p_position: null, p_require_anchor: true }]]);
    await shows('возвращена на прежнее место');
  });

  it('если соседних глав уже нет — спрашивает место и передаёт p_position', async () => {
    await open(true, [
      { id: 'other1', title: 'Начало' },
      { id: 'other2', title: 'Финал' },
    ]);
    await click('Вернуть главу «Пропавшая глава»');
    expect(calls('restore_deleted_chapter')).toHaveLength(0);
    await shows('Прежних соседних глав уже нет · куда поставить');

    const select = await selectOption('1');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['0', 'В начало книги'],
      ['1', 'После «Начало»'],
      ['2', 'В конец книги'],
    ]);

    await click('Поставить');
    expect(calls('restore_deleted_chapter')).toEqual([['restore_deleted_chapter', { p_id: 't1', p_position: 1 }]]);
    await shows('возвращена после «Начало»');
  });

  it('в пустой книге возвращает сразу, не спрашивая место', async () => {
    answer({
      list_deleted_chapters: {
        data: [{ ...rows[0], prev_chapter_id: null, next_chapter_id: null }],
        error: null,
      },
    });
    await open(true, []);
    await click('Вернуть главу «Пропавшая глава»');
    expect(calls('restore_deleted_chapter')).toEqual([['restore_deleted_chapter', { p_id: 't1', p_position: null, p_require_anchor: true }]]);
    await shows('возвращена в книгу');
  });

  it('старый снимок без соседей в непустой книге спрашивает, куда поставить', async () => {
    answer({
      list_deleted_chapters: {
        data: [{ ...rows[0], prev_chapter_id: null, next_chapter_id: null }],
        error: null,
      },
    });
    await open(true, [{ id: 'only', title: 'Единственная' }]);
    await click('Вернуть главу «Пропавшая глава»');
    expect(calls('restore_deleted_chapter')).toHaveLength(0);
    await shows('Прежних соседних глав уже нет · куда поставить');

    await selectOption('0');
    await click('Поставить');
    expect(calls('restore_deleted_chapter')).toEqual([['restore_deleted_chapter', { p_id: 't1', p_position: 0 }]]);
    await shows('возвращена в начало книги');
  });

  it('если список глав не загрузился — не зависает на «Загружаем…», а показывает ошибку', async () => {
    await open(true, null, true);
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('Не удалось загрузить список глав'));
  });

  it('отказ сервера показывает понятный текст', async () => {
    answer({ restore_deleted_chapter: { data: null, error: { message: 'chapter_exists', code: 'P0001' } } });
    await open();
    await click('Вернуть главу «Пропавшая глава»');
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe('Эта глава уже есть в книге.'));
  });

  it('«Удалить навсегда» требует подтверждения', async () => {
    await open();
    await click('Удалить навсегда главу «Пропавшая глава»');
    expect(calls('purge_deleted_chapter')).toHaveLength(0);
    await click('Да, удалить');
    await vi.waitFor(() => expect(calls('purge_deleted_chapter')).toEqual([['purge_deleted_chapter', { p_id: 't1' }]]));
  });

  it('соавтору «Удалить навсегда» не предлагается', async () => {
    await open(false);
    await shows('Пропавшая глава');
    expect(button('Удалить навсегда главу «Пропавшая глава»')).toBeUndefined();
  });

  it('без сети объясняет, почему список пуст, и не спрашивает сервер', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await open();
    await shows('Корзина доступна при подключении к сети.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('если соседей удалил соавтор, пока корзина была открыта (anchor_missing) — открывает выбор места', async () => {
    let restoreAttempt = 0;
    rpc.mockImplementation((name: string) => {
      if (name === 'list_deleted_chapters') return Promise.resolve({ data: rows, error: null });
      restoreAttempt += 1;
      if (restoreAttempt === 1) {
        return Promise.resolve({ data: null, error: { message: 'anchor_missing', code: 'P0001' } });
      }
      return Promise.resolve({ data: 'c1', error: null });
    });
    await open();
    await click('Вернуть главу «Пропавшая глава»');
    await shows('Прежних соседних глав уже нет · куда поставить');
    expect(document.querySelector('[role="alert"]')).toBeNull();

    await selectOption('0');
    await click('Поставить');
    expect(calls('restore_deleted_chapter')).toEqual([
      ['restore_deleted_chapter', { p_id: 't1', p_position: null, p_require_anchor: true }],
      ['restore_deleted_chapter', { p_id: 't1', p_position: 0 }],
    ]);
    await shows('возвращена в начало книги');
  });

  it('двойной клик по «Вернуть» в одном тике отправляет только один запрос', async () => {
    let resolveRestore!: (v: unknown) => void;
    rpc.mockImplementation((name: string) => {
      if (name === 'list_deleted_chapters') return Promise.resolve({ data: rows, error: null });
      return new Promise((resolve) => { resolveRestore = resolve; });
    });
    await open();
    await vi.waitFor(() => expect(button('Вернуть главу «Пропавшая глава»')).toBeTruthy());
    const btn = button('Вернуть главу «Пропавшая глава»')!;
    await act(async () => {
      btn.click();
      btn.click();
    });
    expect(calls('restore_deleted_chapter')).toHaveLength(1);
    await act(async () => { resolveRestore({ data: 'c1', error: null }); });
    await shows('возвращена на прежнее место');
  });

  it('если список глав сократился или опустел при открытом выборе места — select не рассинхронизируется и не дублирует опции', async () => {
    const { render } = await mount({
      chapters: [
        { id: 'x1', title: 'Первая' },
        { id: 'x2', title: 'Вторая' },
        { id: 'x3', title: 'Третья' },
      ],
    });
    await click('Вернуть главу «Пропавшая глава»');
    await shows('Прежних соседних глав уже нет · куда поставить');

    // Соавтор удалил две главы: осталось 1. Значение select зажимается в 1 (а не остаётся 3).
    await render({ chapters: [{ id: 'x1', title: 'Первая' }] });
    const selectAfterShrink = document.querySelector('select') as HTMLSelectElement;
    expect(selectAfterShrink.value).toBe('1');
    expect([...selectAfterShrink.options].map((o) => o.value)).toEqual(['0', '1']);

    // Соавтор удалил и последнюю главу: дубля option value="0" нет.
    await render({ chapters: [] });
    const selectWhenEmpty = document.querySelector('select') as HTMLSelectElement;
    expect(selectWhenEmpty.value).toBe('0');
    expect([...selectWhenEmpty.options].map((o) => o.value)).toEqual(['0']);

    await click('Поставить');
    expect(calls('restore_deleted_chapter')).toEqual([['restore_deleted_chapter', { p_id: 't1', p_position: 0 }]]);
    await shows('возвращена в книгу');
  });

  it('при anchor_missing, если после обновления книга уже пуста — возвращает сразу на 0 без выбора места', async () => {
    let restoreAttempt = 0;
    rpc.mockImplementation((name: string) => {
      if (name === 'list_deleted_chapters') return Promise.resolve({ data: rows, error: null });
      restoreAttempt += 1;
      if (restoreAttempt === 1) {
        return Promise.resolve({ data: null, error: { message: 'anchor_missing', code: 'P0001' } });
      }
      return Promise.resolve({ data: 'c1', error: null });
    });
    const { client } = await mount();
    // Эмулируем свежий пустой список глав в кэше после refetchQueries.
    client.setQueryData(['chapters', 'b1'], []);
    await click('Вернуть главу «Пропавшая глава»');
    await shows('возвращена в книгу');
    expect(document.querySelector('select')).toBeNull();
    expect(calls('restore_deleted_chapter')).toEqual([
      ['restore_deleted_chapter', { p_id: 't1', p_position: null, p_require_anchor: true }],
      ['restore_deleted_chapter', { p_id: 't1', p_position: 0 }],
    ]);
  });

  it('при anchor_missing в пустой книге ошибка повторного возврата показывается пользователю и не роняет промис', async () => {
    let restoreAttempt = 0;
    rpc.mockImplementation((name: string) => {
      if (name === 'list_deleted_chapters') return Promise.resolve({ data: rows, error: null });
      restoreAttempt += 1;
      if (restoreAttempt === 1) {
        return Promise.resolve({ data: null, error: { message: 'anchor_missing', code: 'P0001' } });
      }
      return Promise.resolve({ data: null, error: { message: 'not_found', code: 'P0001' } });
    });
    const { client } = await mount();
    client.setQueryData(['chapters', 'b1'], []);
    await click('Вернуть главу «Пропавшая глава»');
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent)
      .toBe('Этой главы в корзине уже нет: её вернули, удалили навсегда или вышел срок хранения.'));
    expect(button('Вернуть главу «Пропавшая глава»')?.disabled).toBe(false);
    expect(calls('restore_deleted_chapter')).toEqual([
      ['restore_deleted_chapter', { p_id: 't1', p_position: null, p_require_anchor: true }],
      ['restore_deleted_chapter', { p_id: 't1', p_position: 0 }],
    ]);
  });

  it('при anchor_missing без свежего списка глав не ставит главу молча на 0, а показывает ошибку', async () => {
    rpc.mockImplementation((name: string) => {
      if (name === 'list_deleted_chapters') return Promise.resolve({ data: rows, error: null });
      return Promise.resolve({ data: null, error: { message: 'anchor_missing', code: 'P0001' } });
    });
    // Клиент видел пустую книгу, но на сервере уже есть главы (anchor_missing), а кэш глав не обновился.
    await mount({ chapters: [] });
    await click('Вернуть главу «Пропавшая глава»');
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent)
      .toBe('Прежних соседних глав уже нет — выберите, куда поставить главу.'));
    expect(calls('restore_deleted_chapter')).toEqual([
      ['restore_deleted_chapter', { p_id: 't1', p_position: null, p_require_anchor: true }],
    ]);
  });

  it('закрытие и повторное открытие окна во время запроса не показывает старое уведомление в новой сессии', async () => {
    let resolveRestore!: (v: unknown) => void;
    rpc.mockImplementation((name: string) => {
      if (name === 'list_deleted_chapters') return Promise.resolve({ data: rows, error: null });
      return new Promise((resolve) => { resolveRestore = resolve; });
    });
    const { render } = await mount();
    await click('Вернуть главу «Пропавшая глава»');
    // Закрываем и сразу открываем окно снова ДО ответа сервера.
    await render({ open: false });
    await render({ open: true });
    await act(async () => { resolveRestore({ data: 'c1', error: null }); });
    await shows('Пропавшая глава');
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it('мигнувшая сеть не проглатывает итог начатого возврата', async () => {
    let finish!: (value: unknown) => void;
    rpc.mockImplementation((name: string) => (name === 'restore_deleted_chapter'
      ? new Promise((resolve) => { finish = resolve; })
      : Promise.resolve({ data: rows, error: null })));
    await open();
    await click('Вернуть главу «Пропавшая глава»');
    await vi.waitFor(() => expect(calls('restore_deleted_chapter')).toHaveLength(1));
    await act(async () => { window.dispatchEvent(new Event('offline')); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { finish({ data: 'c1', error: null }); });
    await shows('возвращена на прежнее место');
  });
});

describe('корзина с клавиатуры: фокус не пропадает вместе с кнопкой (B-70)', () => {
  const three = ['Первая', 'Вторая', 'Третья'].map((title, i) => ({ ...rows[0], id: `t${i}`, chapter_id: `x${i}`, title }));
  const label = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent;
  const press = async (name: string) => {
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); // список загружен, фокус окна встал
    const el = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)!;
    await act(async () => { el.focus(); el.click(); await new Promise((r) => setTimeout(r, 30)); });
  };
  let left: typeof three;
  beforeEach(() => {
    left = three;
    rpc.mockImplementation(async (name: string, args: { p_id?: string }) => {
      if (name === 'list_deleted_chapters') return { data: left, error: null };
      left = left.filter((x) => x.id !== args.p_id);
      return { data: 'x', error: null };
    });
  });

  it('вопрос ставит фокус на «Отмена», отмена возвращает на «Удалить навсегда»', async () => {
    await mount();
    await press('Удалить навсегда главу «Вторая»');
    expect(label()).toBe('Отмена');
    await press('Отмена');
    expect(label()).toBe('Удалить навсегда главу «Вторая»');
  });

  it('после удаления и возврата — на соседней главе, после последней — на «Закрыть»', async () => {
    await mount();
    await press('Удалить навсегда главу «Вторая»');
    await press('Да, удалить');
    expect(label()).toBe('Вернуть главу «Третья»');
    await press('Вернуть главу «Третья»');
    expect(label()).toBe('Вернуть главу «Первая»');
    await press('Вернуть главу «Первая»');
    expect(label()).toBe('Закрыть');
  });

  it('удалить не вышло — фокус у той же главы', async () => {
    rpc.mockImplementation(async (name: string) => (name === 'list_deleted_chapters' ? { data: three, error: null } : { data: null, error: { message: 'boom' } }));
    await mount();
    await press('Удалить навсегда главу «Первая»');
    await press('Да, удалить');
    expect(label()).toBe('Вернуть главу «Первая»');
  });

  it('прежних соседей нет: фокус на выборе места, после «Отмена» — на «Вернуть»', async () => {
    await mount({ chapters: [{ id: 'other', title: 'Другая' }] });
    await press('Вернуть главу «Первая»');
    expect(document.activeElement?.tagName).toBe('SELECT');
    await press('Отмена');
    expect(label()).toBe('Вернуть главу «Первая»');
  });
});
