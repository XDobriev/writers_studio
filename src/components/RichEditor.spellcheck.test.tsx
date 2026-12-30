// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RichEditor, type Editor } from './RichEditor';
import { setSpellcheckEnabled } from '../lib/spellcheckSetting';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ERRORS = [{ pos: 0, len: 7, word: 'превет!', s: ['привет'] }];

let root: Root | null = null;
let host: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  setSpellcheckEnabled(true);
  fetchMock = vi.fn(async () => new Response(JSON.stringify(ERRORS)));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  act(() => root?.unmount());
  root = null;
  // TipTap уничтожает редактор через setTimeout: без этого он живёт в следующих тестах
  await act(async () => { await vi.runOnlyPendingTimersAsync(); });
  host.remove();
  setSpellcheckEnabled(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function mount(): Promise<Editor> {
  const ref: { editor: Editor | null } = { editor: null };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <RichEditor value="<p>превет! мир</p>" onChange={() => {}} contentKey="c1" onEditor={(e) => { if (e) ref.editor = e; }} />,
    );
  });
  await wait(10);
  return ref.editor!;
}

const type = (editor: Editor, text: string) => act(() => { editor.view.dispatch(editor.state.tr.insertText(text, 1)); });
// мягкие переносы режут подчёркнутое слово на несколько span, поэтому считаем только наличие
const underlined = () => host.querySelector('.lt-spell') !== null;
const toggle = (on: boolean) => act(() => { setSpellcheckEnabled(on); });

describe('проверка орфографии включена', () => {
  it('после вставки перед опечаткой применяет только ответ для нового текста', async () => {
    let answer!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }));
    fetchMock.mockResolvedValueOnce(Response.json([{ pos: 4, len: 6, word: 'превет', s: ['привет'] }]));
    const editor = await mount();
    await wait(2000);

    type(editor, 'Вам ');
    await act(async () => { answer(Response.json([{ pos: 0, len: 6, word: 'превет', s: ['привет'] }])); });
    expect(underlined()).toBe(false);

    await wait(2000);
    const marked = [...host.querySelectorAll('.lt-spell')].map(span => span.textContent).join('');
    expect(marked).toBe('превет');
  });

  it('отправляет текст в Яндекс без куки и подчёркивает ошибку', async () => {
    await mount();
    await wait(2000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('speller.yandex.net');
    expect(init.credentials).toBe('omit');
    expect((init.body as URLSearchParams).get('text')).toBe('превет! мир');
    expect(underlined()).toBe(true);
  });
});

describe('проверка орфографии выключена', () => {
  it('не делает ни одного запроса ни при открытии, ни после правок', async () => {
    setSpellcheckEnabled(false);
    const editor = await mount();
    await wait(5000);
    type(editor, 'а');
    await wait(5000);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(underlined()).toBe(false);
  });

  it('выключили при открытом редакторе: отложенный запрос не уходит, подчёркивания исчезают', async () => {
    const editor = await mount();
    await wait(2000);
    expect(underlined()).toBe(true);
    fetchMock.mockClear();

    type(editor, 'а');
    toggle(false);
    expect(underlined()).toBe(false);
    await wait(5000);
    type(editor, 'б');
    await wait(5000);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('выключили во время запроса: запрос прерывается, ответ не подчёркивает', async () => {
    let answer: (r: Response) => void = () => {};
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve; }));
    await mount();
    await wait(2000);
    const { signal } = fetchMock.mock.calls[0][1] as RequestInit;

    toggle(false);
    expect(signal?.aborted).toBe(true);
    await act(async () => { answer(new Response(JSON.stringify(ERRORS))); });
    await wait(10);

    expect(underlined()).toBe(false);
  });

  it('выключили в другой вкладке: следующая проверка не отправляется', async () => {
    const editor = await mount();
    await wait(2000);
    fetchMock.mockClear();

    type(editor, 'а');
    // другая вкладка пишет в общий localStorage; событие `storage` может прийти позже таймера
    localStorage.setItem('as-spellcheck', 'off');
    await wait(5000);
    expect(fetchMock).not.toHaveBeenCalled();

    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'as-spellcheck' })); });
    expect(underlined()).toBe(false);
  });

  it('включили обратно: проверка идёт без новой правки', async () => {
    setSpellcheckEnabled(false);
    await mount();
    await wait(2000);

    toggle(true);
    await wait(2000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(underlined()).toBe(true);
  });
});

describe('человек ещё не выбрал', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => window.history.pushState({}, '', '/'));

  const offer = () => host.querySelector<HTMLElement>('.spell-offer');
  const press = (label: string) => act(() => {
    [...offer()!.querySelectorAll('button')].find((b) => b.textContent === label)!.click();
  });

  it('в Яндекс ничего не уходит, а редактор спрашивает и предупреждает о передаче текста', async () => {
    const editor = await mount();
    await wait(5000);
    type(editor, 'а');
    await wait(5000);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(offer()?.textContent).toContain('Проверять орфографию?');
    expect(offer()?.textContent).toContain('Яндекс');
  });

  it('«Включить»: проверка начинается сразу, вопрос исчезает', async () => {
    await mount();
    await press('Включить');
    await wait(2000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(offer()).toBeNull();
  });

  it('«Не надо»: запросов нет, вопрос исчезает и не возвращается', async () => {
    await mount();
    await press('Не надо');
    await wait(5000);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(offer()).toBeNull();
    expect(localStorage.getItem('as-spellcheck')).toBe('off');
  });

  it.each(['Включить', 'Не надо'])('«%s»: курсор остаётся в тексте, а после ответа с клавиатуры переходит в него', async (label) => {
    const editor = await mount();
    const text = editor.view.dom;
    const answer = () => [...offer()!.querySelectorAll('button')].find((b) => b.textContent === label)!;
    act(() => text.focus());
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { answer().dispatchEvent(down); });
    expect(down.defaultPrevented).toBe(true);
    await press(label);
    expect(document.activeElement).toBe(text);

    act(() => { localStorage.clear(); });
    act(() => root!.unmount());
    host.remove();
    const again = (await mount()).view.dom;
    act(() => answer().focus());
    await press(label);
    expect(offer()).toBeNull();
    expect(document.activeElement).toBe(again);
  });

  it('в публичном демо не спрашивает', async () => {
    window.history.pushState({}, '', '/demo');
    await mount();

    expect(offer()).toBeNull();
  });
});

describe('окошко с вариантами исправления', () => {
  async function openPopup() {
    const editor = await mount();
    await wait(2000);
    vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: 2, inside: 0 });
    await act(async () => { host.querySelector('.lt-spell')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    return document.querySelector<HTMLElement>('.spell-popup')!;
  }

  it('подписано «Проверка правописания: Яндекс.Спеллер» со ссылкой', async () => {
    const popup = await openPopup();
    const link = popup.querySelector('a')!;

    expect(link.textContent).toBe('Проверка правописания: Яндекс.Спеллер');
    expect(link.getAttribute('href')).toBe('http://api.yandex.ru/speller/');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('не выходит за край экрана: сдвигается влево и открывается над словом', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('spell-popup')) return new DOMRect(0, 0, 300, 200);
      if (this.classList.contains('lt-spell')) return new DOMRect(1000, 700, 60, 20);
      return new DOMRect();
    });

    const popup = await openPopup();

    expect(popup.style.left).toBe(`${window.innerWidth - 300 - 8}px`);
    expect(popup.style.top).toBe(`${700 - 200 - 6}px`);
  });
});

describe('перепроверка слова без соседей (F-23)', () => {
  const methods = () => fetchMock.mock.calls.map(([url]) => String(url).split('/').pop());
  const flag = (word: string) => ({ code: 1, pos: 0, len: 7, word, s: ['другое'] });
  /** Ответ по всему тексту — `found`, по словам без соседей — `alone` на каждое. */
  const speller = (found: ReturnType<typeof flag>[], alone: unknown[][] | 'сбой') => {
    fetchMock.mockImplementation(async (url: string) => {
      if (!String(url).endsWith('checkTexts')) return Response.json(found);
      return alone === 'сбой' ? new Response('', { status: 500 }) : Response.json(alone);
    });
  };

  it('не подчёркивает слово, которое само по себе верное', async () => {
    speller([flag('порой')], [[]]);
    await mount();
    await wait(2000);
    expect(underlined()).toBe(false);
    const [url, options] = fetchMock.mock.calls[1];
    expect(url).toContain('checkTexts');
    expect(options.credentials).toBe('omit');
    expect(new URLSearchParams(options.body).getAll('text')).toEqual(['порой']);
  });

  it('оставляет подтверждённую ошибку и не спрашивает о том же слове второй раз', async () => {
    speller([flag('ноч')], [[flag('ноч')]]);
    const editor = await mount();
    await wait(2000);
    expect(underlined()).toBe(true);
    type(editor, 'Вам ');
    await wait(2000);
    expect(methods()).toEqual(['checkText', 'checkTexts', 'checkText']);
    expect(underlined()).toBe(true);
  });

  it('оставляет подчёркивание, если перепроверить не вышло', async () => {
    speller([flag('гдеждал')], 'сбой');
    await mount();
    await wait(2000);
    expect(underlined()).toBe(true);
  });

  it('не перепроверяет выражение из двух слов: ошибка в нём видна только вместе', async () => {
    speller([flag('пол ночи')], [[]]);
    await mount();
    await wait(2000);
    expect(underlined()).toBe(true);
    expect(methods()).toEqual(['checkText']);
  });

  it('после выключения проверки второй запрос не уходит', async () => {
    fetchMock.mockImplementation(async () => {
      setSpellcheckEnabled(false);
      return Response.json([flag('зачадила')]);
    });
    await mount();
    await wait(2000);
    expect(methods()).toEqual(['checkText']);
  });
});
