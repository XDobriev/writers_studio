// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { EMPTY_SHEET } from '../lib/characterSheet';
import type { HeroDraft } from '../lib/pendingHero';

const { save, load, clear, trackGoal, build, download } = vi.hoisted(() => ({
  save: vi.fn(), load: vi.fn(), clear: vi.fn(), trackGoal: vi.fn(), build: vi.fn(), download: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/pendingHero', () => ({ savePendingHero: save, loadPendingHero: load, clearPendingHero: clear }));
vi.mock('../lib/analytics', () => ({ trackGoal }));
vi.mock('../lib/characterSheetDocx', () => ({ buildSheetDocx: build }));
vi.mock('../lib/download', () => ({ triggerDownload: download }));

import { CharacterQuestionnaire } from './CharacterQuestionnaire';

const stored = (over: Partial<HeroDraft> = {}): HeroDraft => ({
  sheet: { ...EMPTY_SHEET, name: 'Марта Вересова', gap: 'Собрала чемодан' }, full: true, heroId: 'h1', bookId: 'b1', saveRequested: false, ...over,
});

let root: Root;
let host: HTMLDivElement;
const Where = () => {
  const { pathname, search, state } = useLocation();
  return createElement('i', { id: 'where', 'data-hero-saved': state?.heroSaved }, pathname + search);
};
const where = () => host.querySelector('#where')!.textContent;
const paper = () => host.querySelector('.hq__paper')!.textContent!;
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label);
const click = (label: string) => act(async () => { button(label)!.click(); });

async function type(id: string, value: string) {
  const el = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
  await act(async () => {
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(CharacterQuestionnaire), createElement(Where))); });
}

beforeEach(() => {
  save.mockReset().mockResolvedValue(true);
  load.mockReset().mockResolvedValue(null);
  clear.mockReset().mockResolvedValue(undefined);
  build.mockReset().mockResolvedValue(new Blob(['x']));
  download.mockReset();
  trackGoal.mockReset();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

describe('анкета персонажа', () => {
  it('сначала показан пример, с первой буквы только свой герой', async () => {
    await mount();
    expect(paper()).toContain('Иней Ворон');
    await type('hq-name', 'Марта');
    expect(paper()).toContain('На пороге Марта.');
    expect(paper()).toContain('Из темноты никто не отвечает');
    expect(paper()).not.toContain('Иней');
    expect(paper()).not.toContain('картограф');
  });

  it('ответ сразу виден в карточке, реплика звучит в сцене', async () => {
    await mount();
    await click('Полная');
    await type('hq-gap', 'Шутит о побеге');
    expect(host.querySelector('.hq__card .on')?.textContent).toBe('РазрывШутит о побеге');
    await type('hq-quote', 'Я открою.');
    expect(paper()).toContain('— Я открою, — доносится из темноты.');
    expect(host.querySelector('.hq__quote.on')?.textContent).toBe('«Я открою.»');
  });

  it('переход к краткой анкете ответы не стирает', async () => {
    await mount();
    await click('Полная');
    await type('hq-gap', 'Шутит о побеге');
    await click('Краткая');
    expect(host.querySelector('#hq-gap')).toBeNull();
    await click('Полная');
    expect(host.querySelector<HTMLTextAreaElement>('#hq-gap')!.value).toBe('Шутит о побеге');
  });

  it('черновик возвращается после перезагрузки, но не затирает уже набранное', async () => {
    load.mockResolvedValueOnce(stored());
    await mount();
    expect(host.querySelector<HTMLTextAreaElement>('#hq-gap')!.value).toBe('Собрала чемодан');
    await act(async () => { root.unmount(); });
    host.remove();

    let answer!: (d: HeroDraft) => void;
    load.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await mount();
    await type('hq-name', 'Лев');
    await act(async () => { answer(stored()); });
    expect(host.querySelector<HTMLInputElement>('#hq-name')!.value).toBe('Лев');
  });

  it('правка записывается после паузы и при уходе со страницы', async () => {
    vi.useFakeTimers();
    await mount();
    await type('hq-name', 'Ма');
    await type('hq-name', 'Марта');
    expect(save).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(400); });
    expect(save).toHaveBeenCalledOnce();
    await type('hq-name', 'Марта В');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(save.mock.calls[1][0].sheet.name).toBe('Марта В');
  });

  it('без имени в книгу не сохраняет, а просит его вписать', async () => {
    await mount();
    await click('Сохранить в книгу');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Впишите имя героя');
    expect(document.activeElement?.id).toBe('hq-name');
    expect(where()).toBe('/');
    await type('hq-name', 'Марта');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('с именем просит полку сохранить героя и ведёт на вход; отложенная запись просьбу не снимает', async () => {
    await mount();
    await type('hq-name', 'Марта');
    await click('Сохранить в книгу');
    expect(where()).toBe('/login?tab=signup');
    expect(host.querySelector('#where[data-hero-saved="true"]')).not.toBeNull();
    await act(async () => { root.render(createElement('p')); });
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][0]).toMatchObject({ saveRequested: true, sheet: { name: 'Марта' } });
    expect(save.mock.calls[0][0].heroId).toMatch(/^[\da-f-]{36}$/);
  });

  it('если браузер не хранит данные, говорит об этом до входа', async () => {
    save.mockResolvedValue(false);
    await mount();
    await type('hq-name', 'Марта');
    await click('Сохранить в книгу');
    expect(host.textContent).toContain('Браузер не дал сохранить анкету');
    expect(where()).toBe('/');
    await click('Продолжить без анкеты');
    expect(where()).toBe('/login?tab=signup');
  });

  it('в своём отрывке находит имя в падежах', async () => {
    await mount();
    await type('hq-name', 'Марта Вересова');
    await click('Попробовать на своём отрывке');
    await type('hq-excerpt', 'Он ждал Марту.\nПисьмо отдали Вересовой.');
    expect([...host.querySelectorAll('.hq__paper .asheet__name')].map((n) => n.textContent)).toEqual(['Марту', 'Вересовой']);
    expect(host.textContent).toContain('Студия нашла имя в отрывке: 2');
    await click('Вернуть сцену');
    expect(paper()).toContain('На пороге Марта Вересова.');
  });

  it('«Очистить» спрашивает и заводит нового героя с новым id', async () => {
    load.mockResolvedValueOnce(stored());
    await mount();
    await click('Очистить');
    expect(clear).not.toHaveBeenCalled();
    await click('Стереть');
    expect(clear).toHaveBeenCalled();
    expect(paper()).toContain('Иней Ворон');
    await type('hq-name', 'Лев');
    await click('Сохранить в книгу');
    expect(save.mock.calls.at(-1)![0].heroId).not.toBe('h1');
  });

  it('пустая анкета скачивается бланком, заполненная с ответами; сбой виден', async () => {
    await mount();
    await click('Скачать бланк');
    expect(build).toHaveBeenLastCalledWith(EMPTY_SHEET);
    await type('hq-name', 'Марта');
    await click('Скачать DOCX');
    expect(download.mock.calls.map((c) => c[1])).toEqual(['Анкета персонажа.docx', 'Анкета персонажа. Марта.docx']);
    build.mockRejectedValueOnce(new Error('x'));
    await click('Скачать DOCX');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Файл не скачался');
  });

  it('сбой показан у нажатой кнопки: копирование внизу анкеты, скачивание вверху', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    await mount();
    await type('hq-name', 'Марта');
    const alerts = () => [...host.querySelectorAll('[role="alert"]')];
    const status = () => host.querySelector('.asheet__status')!;

    await click('Скопировать текстом');
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].textContent).toContain('Браузер не дал скопировать текст');
    expect(alerts()[0].nextElementSibling).toBe(status());

    build.mockRejectedValue(new Error('offline'));
    await click('Скачать DOCX');
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].textContent).toContain('Файл не скачался');
    expect(alerts()[0].previousElementSibling).toBe(host.querySelector('.hq__bar'));

    await click('Скачать пустой бланк (DOCX)');
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].nextElementSibling).toBe(status());
  });

  it('в цели Метрики не попадают ответы', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await mount();
    await type('hq-name', 'Тайна');
    await type('hq-name', 'Тайна2');
    await click('Скопировать текстом');
    await click('Скачать DOCX');
    await click('Сохранить в книгу');
    expect(writeText.mock.calls[0][0]).toContain('Имя: Тайна2');
    expect(trackGoal.mock.calls).toEqual([['hero_start'], ['hero_copy'], ['hero_download'], ['hero_save_click']]);
  });
});
