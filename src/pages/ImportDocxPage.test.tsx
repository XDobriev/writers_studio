// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { MeasuredManuscript } from '../lib/manuscriptVolume';

const { measure, save, trackGoal } = vi.hoisted(() => ({ measure: vi.fn(), save: vi.fn(), trackGoal: vi.fn() }));
vi.mock('../lib/manuscriptVolume', () => ({ measureManuscript: measure }));
vi.mock('../lib/pendingManuscript', () => ({ savePendingManuscript: save }));
vi.mock('../lib/analytics', () => ({ trackGoal }));

import ImportDocxPage from './ImportDocxPage';

vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: null }) }));

const manuscript = (title: string, over: Partial<MeasuredManuscript> = {}): MeasuredManuscript => ({
  title, needsPro: false, hasNotes: false, chars: 80_000, words: 12_000,
  chapters: [
    { title: 'Первая', html: '<p>Текст первой</p>', chars: 60_000, words: 9_000 },
    { title: 'Вторая', html: '<p>Текст второй</p>', chars: 20_000, words: 3_000 },
  ],
  ...over,
});

let root: Root;
let host: HTMLDivElement;
const Where = () => createElement('i', { id: 'where' }, useLocation().pathname + useLocation().search);
const text = () => host.textContent!.replace(/\u00a0/g, ' ');
const where = () => host.querySelector('#where')!.textContent;
const picker = () => host.querySelector('.idocx')!;
const fileInput = () => host.querySelector<HTMLInputElement>('input[type="file"]')!;
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
const click = (label: string) => act(async () => { button(label)!.click(); });
const chapters = () => [...host.querySelectorAll('.idocx__chapters li')].map((li) => li.textContent!.replace(/\u00a0/g, ' '));

async function choose(name: string) {
  Object.defineProperty(fileInput(), 'files', { configurable: true, value: [new File(['x'], name)] });
  await act(async () => { fileInput().dispatchEvent(new Event('change', { bubbles: true })); });
}

beforeEach(async () => {
  measure.mockReset().mockResolvedValue(manuscript('Мой роман'));
  save.mockReset().mockResolvedValue(true);
  trackGoal.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(ImportDocxPage), createElement(Where))); });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('выбор файла на /import-docx (G-30)', () => {
  it('выбранный файл показывает главы с объёмом и общий объём', async () => {
    expect(button('Сохранить как книгу')).toBeUndefined();
    await choose('Роман.docx');
    expect(chapters()).toEqual(['Первая60 000 знаков', 'Вторая20 000 знаков']);
    const summary = picker().querySelector('[role="status"]')!.textContent!.replace(/\u00a0/g, ' ');
    expect(summary).toContain('Глав: 2');
    expect(summary).toContain('80 000 знаков');
    expect(summary).toContain('2 авторских листа');
    // Название книги и глав — текст автора: Вебвизор его не пишет.
    expect(host.querySelector('.idocx__chapters')!.closest('.ym-hide-content')).not.toBeNull();
    expect(measure.mock.calls[0][0].name).toBe('Роман.docx');
  });

  it('перетащенный файл читается так же', async () => {
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [new File(['x'], 'Роман.docx')] } });
    await act(async () => { picker().dispatchEvent(drop); });
    expect(drop.defaultPrevented).toBe(true);
    expect(chapters()).toHaveLength(2);
  });

  it('сохранение кладёт исходный файл в браузер и ведёт на регистрацию', async () => {
    await choose('Роман.docx');
    await click('Сохранить как книгу');
    expect(save.mock.calls[0][0].name).toBe('Роман.docx');
    expect(where()).toBe('/login?tab=signup');
  });

  it('о Pro для FB2 и EPUB предупреждает до регистрации', async () => {
    measure.mockResolvedValueOnce(manuscript('Мой роман', { needsPro: true }));
    await choose('Роман.fb2');
    await click('Сохранить как книгу');
    expect(text()).toContain('Перенос FB2 и EPUB в книгу входит в Pro.');
    expect(save).not.toHaveBeenCalled();
    await click('Продолжить');
    expect(save).toHaveBeenCalledOnce();
    expect(where()).toBe('/login?tab=signup');
  });

  it('нечитаемый файл называет причину и не убирает прежние главы', async () => {
    await choose('Роман.docx');
    measure.mockRejectedValueOnce(new Error('В файле не найден текст.'));
    await choose('Пустой.docx');
    expect(picker().querySelector('[role="alert"]')?.textContent).toContain('В файле не найден текст.');
    expect(chapters()).toHaveLength(2);
  });

  describe('сообщение под кнопкой', () => {
    const scroll = () => vi.mocked(Element.prototype.scrollIntoView);
    const screen = (phone: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: phone }));
    afterEach(() => vi.unstubAllGlobals());

    it('на телефоне поднимается на экран: и отказ, и повторный отказ, и предупреждение о Pro', async () => {
      screen(true);
      measure.mockRejectedValueOnce(new Error('Файл пустой.'));
      await choose('Пустой.txt');
      expect(scroll()).toHaveBeenCalledTimes(1);
      expect(scroll().mock.contexts[0]).toBe(picker());

      measure.mockRejectedValueOnce(new Error('Файл пустой.'));
      await choose('Пустой.txt');
      expect(scroll()).toHaveBeenCalledTimes(2);

      measure.mockResolvedValueOnce(manuscript('Мой роман', { needsPro: true }));
      await choose('Роман.fb2');
      expect(scroll()).toHaveBeenCalledTimes(2);
      await click('Сохранить как книгу');
      expect(scroll()).toHaveBeenCalledTimes(3);
    });

    it('на компьютере страница не сдвигается', async () => {
      screen(false);
      measure.mockRejectedValueOnce(new Error('Файл пустой.'));
      await choose('Пустой.txt');
      expect(scroll()).not.toHaveBeenCalled();
    });
  });

  it('из двух файлов подряд показывается последний', async () => {
    let slow!: (m: MeasuredManuscript) => void;
    measure.mockReturnValueOnce(new Promise((r) => { slow = r; }));
    await choose('Долгий.docx');
    measure.mockResolvedValueOnce(manuscript('Быстрый'));
    await choose('Быстрый.docx');
    await act(async () => { slow(manuscript('Долгий')); });
    expect(text()).toContain('Быстрый');
    expect(text()).not.toContain('Долгий');
  });

  it('если браузер не даёт сохранить файл, говорит об этом до регистрации', async () => {
    save.mockResolvedValueOnce(false);
    await choose('Роман.docx');
    await click('Сохранить как книгу');
    expect(text()).toContain('выбрать файл ещё раз');
    expect(where()).toBe('/');
    await click('Продолжить');
    expect(where()).toBe('/login?tab=signup');
  });

  it('длинный список глав раскрывается целиком', async () => {
    measure.mockResolvedValueOnce(manuscript('Мой роман', {
      chapters: Array.from({ length: 24 }, (_, i) => ({ title: `Номер ${i + 1}`, html: '<p>.</p>', chars: 10, words: 1 })),
    }));
    await choose('Роман.docx');
    expect(chapters()).toHaveLength(10);
    await click('Все главы: 24');
    expect(chapters()).toHaveLength(24);
  });

  it('нижняя кнопка ведёт к выбору файла, а после выбора — к сохранению', async () => {
    const open = vi.spyOn(fileInput(), 'click');
    await click('Загрузить рукопись бесплатно');
    expect(open).toHaveBeenCalledOnce();
    expect(where()).toBe('/');
    await choose('Роман.docx');
    await click('Загрузить рукопись бесплатно');
    expect(open).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button('Сохранить как книгу'));
  });

  it('цели Метрики свои, без имени файла и текста', async () => {
    await choose('Тайна.docx');
    await click('Сохранить как книгу');
    expect(trackGoal.mock.calls).toEqual([['import_file_open'], ['import_save_click']]);
  });
});
