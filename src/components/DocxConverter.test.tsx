// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { DocxBook, DocxChapter } from '../lib/docxConverter';

const { read, readCover, save, trackGoal, triggerDownload } = vi.hoisted(() => ({
  read: vi.fn(), readCover: vi.fn(), save: vi.fn(), trackGoal: vi.fn(), triggerDownload: vi.fn(),
}));
vi.mock('../lib/docxConverter', () => ({ readDocxBook: read, readCover }));
vi.mock('../lib/pendingManuscript', () => ({ savePendingManuscript: save }));
vi.mock('../lib/analytics', () => ({ trackGoal }));
vi.mock('../lib/download', () => ({ triggerDownload }));

import { DocxConverter } from './DocxConverter';

const chapter = (title: string): DocxChapter => ({ title, html: `<p>${title}</p>`, preview: `<p>Текст: ${title}</p>`, chars: 1000 });
const makeBook = (title: string, over: Partial<DocxBook> = {}): DocxBook => ({
  title, author: 'Анна Корвин', notices: ['Комментарии не переносятся.'],
  modes: ['headings', 'single'], mode: 'headings',
  chapters: [chapter('Первая'), chapter('Вторая'), chapter('Третья')],
  split: () => [chapter('Глава 1')],
  build: vi.fn(async (format) => ({ blob: new Blob(['x']), name: `роман.${format}`, lostImages: 0 })),
  release: vi.fn(),
  ...over,
});

let root: Root;
let host: HTMLDivElement;
const Where = () => createElement('i', { id: 'where' }, useLocation().pathname + useLocation().search);
const text = () => host.textContent!.replace(/\u00a0/g, ' ');
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label) || b.getAttribute('aria-label') === label);
const click = (label: string) => act(async () => { button(label)!.click(); });
const field = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!;
const sheet = () => host.querySelector('.sheet')!.textContent!;

async function pick(selector: string, file: File) {
  const input = host.querySelector<HTMLInputElement>(selector)!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}
const choose = (name = 'Роман.docx') => pick('input[aria-label="Файл рукописи"]', new File(['x'], name));
const chooseCover = () => pick('input[aria-label="Обложка"]', new File(['x'], 'обложка.png'));
async function type(id: string, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(id), value);
    field(id).dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  URL.createObjectURL = () => 'blob:cover';
  URL.revokeObjectURL = vi.fn();
  read.mockReset().mockResolvedValue(makeBook('Мой роман'));
  readCover.mockReset().mockResolvedValue({ data: new ArrayBuffer(1), mime: 'image/png', ext: 'png' });
  save.mockReset().mockResolvedValue(true);
  trackGoal.mockReset();
  triggerDownload.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(DocxConverter), createElement(Where))); });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('конвертер DOCX', () => {
  it('в телефонной раскладке выбор главы прокручивает к странице книги', async () => {
    // Граница берётся из стилей: разойдутся — нажатие снова ничего не покажет.
    const phone = readFileSync('src/styles/docx-converter.css', 'utf8').match(/Телефон:[^@]*@media (\([^)]*\))/)![1];
    const scroll = vi.fn();
    const was = { matchMedia: window.matchMedia, scroll: Element.prototype.scrollIntoView };
    window.matchMedia = ((query: string) => ({ matches: query === phone })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView = scroll;
    try {
      await choose();
      await click('Вторая');
      expect(scroll).toHaveBeenCalledTimes(1);
      // Строка оглавления бывает на тысячу пикселей ниже начала страницы.
      await click('Оглавление');
      await act(async () => { host.querySelectorAll<HTMLButtonElement>('.book-preview-toc-row')[2].click(); });
      expect(sheet()).toContain('Текст: Третья');
      expect(scroll).toHaveBeenCalledTimes(2);
    } finally {
      window.matchMedia = was.matchMedia;
      Element.prototype.scrollIntoView = was.scroll;
    }
  });

  it('деление на главы и «Другой файл» 44 px и на сенсорном экране шире телефона', () => {
    const css = readFileSync('src/styles/docx-converter.css', 'utf8').replace(/\r\n/g, '\n');
    const touch = css.match(/@media \(pointer: coarse\) \{\n[\s\S]*?\n\}/)![0];
    expect(touch).toContain('.conv .conv__mode .input { height: 44px; }');
    expect(touch).toContain('.conv .conv__other { min-height: 44px; }');
    // Строка состояния иначе обрезала бы кнопку своими 36 px.
    expect(touch).toMatch(/\.conv \.status \{ height: auto;/);
  });

  // На телефоне свёрнутый лист обрезан, а «Раскрыть главу» есть только у главы.
  it('оглавление показано целиком, глава свёрнута с кнопкой', async () => {
    await choose();
    const open = () => host.querySelector('.sheet-wrap')!.classList.contains('sheet-wrap--open');
    await click('Оглавление');
    expect(open()).toBe(true);
    await click('Вторая');
    expect(open()).toBe(false);
    expect(button('Раскрыть главу')).toBeDefined();
  });

  it('открывается примером, скачать пример нельзя', () => {
    expect(text()).toContain('Северный архив');
    expect(host.querySelector('.status')!.textContent).toContain('Пример');
    expect(button('Выбрать файл Word')).toBeDefined();
    expect(button('Скачать')).toBeUndefined();
    expect(button('Открыть в студии')).toBeUndefined();
  });

  it('файл показывает свои главы, данные и то, что изменится', async () => {
    await choose();
    expect(field('conv-title').value).toBe('Мой роман');
    expect(field('conv-author').value).toBe('Анна Корвин');
    expect(sheet()).toContain('Текст: Первая');
    expect(text()).toContain('Комментарии не переносятся.');
    await click('Вторая');
    expect(sheet()).toContain('Текст: Вторая');
    await click('Титул');
    expect(sheet()).toContain('Мой роман');
    await click('Оглавление');
    expect(sheet()).toContain('Третья');
  });

  it('в файл идут исправленные название, автор и обложка', async () => {
    const book = makeBook('Мой роман');
    read.mockResolvedValueOnce(book);
    await choose();
    await type('conv-title', 'Архив');
    await type('conv-author', 'А. Корвин');
    await chooseCover();
    await click('Скачать EPUB');
    expect(book.build).toHaveBeenCalledWith('epub', { title: 'Архив', author: 'А. Корвин', chapters: book.chapters, cover: { data: expect.any(ArrayBuffer), mime: 'image/png', ext: 'png' } });
    expect(triggerDownload).toHaveBeenCalledWith(expect.any(Blob), 'роман.epub');
  });

  it('студию предлагает только после скачивания и говорит, что перейдёт', async () => {
    await choose();
    expect(button('Открыть в студии')).toBeUndefined();
    await click('Скачать FB2');
    expect(text()).toContain('роман.fb2 скачан.');
    expect(text()).toContain('название, обложку и деление на главы вы выберете там заново');
    await click('Открыть в студии');
    expect(save.mock.calls[0][0].name).toBe('Роман.docx');
    expect(host.querySelector('#where')?.textContent).toBe('/login?tab=signup');
  });

  it('о непрочитанных картинках говорит прямо', async () => {
    read.mockResolvedValueOnce(makeBook('Мой роман', { build: async () => ({ blob: new Blob(), name: 'роман.fb2', lostImages: 2 }) }));
    await choose();
    await click('Скачать FB2');
    expect(text()).toContain('Картинок не прочитано: 2');
  });

  it('второй файл не наследует данные первого', async () => {
    const first = makeBook('Мой роман');
    read.mockResolvedValueOnce(first);
    await choose();
    await type('conv-title', 'Правка');
    await chooseCover();
    await click('Скачать FB2');
    read.mockResolvedValueOnce(makeBook('Другой', { author: '' }));
    await choose('Другой.docx');
    expect(field('conv-title').value).toBe('Другой');
    expect(field('conv-author').value).toBe('');
    expect(sheet()).toContain('Текст: Первая');
    expect(host.querySelector('.conv__cover--set')).toBeNull();
    expect(button('Открыть в студии')).toBeUndefined();
    expect(first.release).toHaveBeenCalled();
  });

  it('смена деления с последней главы возвращает к первой', async () => {
    await choose();
    await click('Третья');
    const select = host.querySelector('select')!;
    await act(async () => { select.value = 'single'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(sheet()).toContain('Текст: Глава 1');
    expect(text()).toContain('1 из 1');
  });

  it('двойное нажатие скачивает один файл', async () => {
    let finish!: () => void;
    const build = vi.fn(() => new Promise<{ blob: Blob; name: string; lostImages: number }>((r) => { finish = () => r({ blob: new Blob(), name: 'роман.fb2', lostImages: 0 }); }));
    read.mockResolvedValueOnce(makeBook('Мой роман', { build }));
    await choose();
    await act(async () => { const b = button('Скачать FB2')!; b.click(); b.click(); });
    expect(button('Собираем')!.disabled).toBe(true);
    await act(async () => { finish(); });
    expect(build).toHaveBeenCalledOnce();
    expect(triggerDownload).toHaveBeenCalledOnce();
  });

  it('сбой сборки назван словами, кнопка снова доступна', async () => {
    read.mockResolvedValueOnce(makeBook('Мой роман', { build: async () => { throw new RangeError('Invalid string length'); } }));
    await choose();
    await click('Скачать FB2');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Не удалось собрать FB2');
    expect(button('Скачать FB2')!.disabled).toBe(false);
    expect(trackGoal).not.toHaveBeenCalledWith('conv_fb2');
  });

  it('файл не прочитан: причина названа, прежняя рукопись на месте', async () => {
    await choose();
    read.mockRejectedValueOnce(new Error('Здесь нужен файл Word.'));
    await choose('Роман.txt');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Здесь нужен файл Word.');
    expect(text()).toContain('Мой роман');
  });

  it('в цели Метрики не попадают имя файла и название', async () => {
    await choose('Тайна.docx');
    await click('Скачать FB2');
    await click('Скачать EPUB');
    await click('Открыть в студии');
    expect(trackGoal.mock.calls).toEqual([['conv_file_open'], ['conv_fb2'], ['conv_epub'], ['conv_studio_click']]);
  });
});
