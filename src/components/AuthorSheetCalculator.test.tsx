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

import { AuthorSheetCalculator } from './AuthorSheetCalculator';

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
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
const click = (label: string) => act(async () => { button(label)!.click(); });
const answer = () => host.querySelector('.asheet__answer')!.textContent!.replace(/\u00a0/g, ' ');

async function choose(name: string) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], name)] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}
async function type(value: string) {
  const input = host.querySelector<HTMLInputElement>('#asheet-chars')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  measure.mockReset().mockResolvedValue(manuscript('Мой роман'));
  save.mockReset().mockResolvedValue(true);
  trackGoal.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(MemoryRouter, null, createElement(AuthorSheetCalculator), createElement(Where))); });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('калькулятор авторских листов', () => {
  it('открывается примером, и пример назван примером', () => {
    expect(answer()).toContain('7,8 авторского листа');
    expect(answer()).toContain('173');
    expect(text()).toContain('Северный архив');
    expect(text()).toContain('Пример');
    expect(button('Сохранить как книгу')).toBeUndefined();
  });

  it('в примере сразу видно, как отношения изменились между главами', async () => {
    const history = () => [...host.querySelectorAll('.asheet__history li')].map((li) => li.textContent);
    expect(history()).toHaveLength(2);
    expect(history()[0]).toContain('проводник');
    expect(history()[1]).toContain('скрывает');
    await click('Трактир «Серая Цапля»');
    expect(history()).toHaveLength(1);
  });

  it('число считается сразу, а окно студии остаётся на месте', async () => {
    await type('400 000 знаков');
    expect(answer()).toContain('10 авторских листов');
    expect(text()).toContain('≈ 61 500');
    expect(text()).toContain('Северный архив');
    await type('');
    expect(answer()).toContain('—');
  });

  it('в примере сумма глав сходится с ответом', () => {
    const volumes = [...host.querySelectorAll('.asheet__volume')].map((v) => Number(v.textContent!.replace(',', '.')));
    expect(volumes.reduce((sum, v) => sum + v, 0)).toBeCloseTo(7.8, 5);
  });

  it('о стихах сказано рядом с ответом, до рукописи', () => {
    expect(host.querySelector('.asheet__bar')!.textContent).toContain('700 строк');
  });

  it('очищенное поле возвращает объём открытого файла', async () => {
    await choose('Роман.docx');
    const input = host.querySelector<HTMLInputElement>('#asheet-chars')!;
    await act(async () => { input.focus(); });
    await type('400000');
    expect(answer()).toContain('10 авторских листов');
    await type('');
    expect(input.value).toBe('');
    await act(async () => { input.blur(); });
    expect(input.value.replace(/\u00a0/g, ' ')).toBe('80 000');
    expect(answer()).toContain('2 авторских листа');
    expect(text()).toContain('Файл прочитан на вашем устройстве');
  });

  it('о посчитанных сносках говорит, пока ответ относится к файлу с ними', async () => {
    expect(text()).not.toContain('Сноски посчитаны');
    measure.mockResolvedValueOnce(manuscript('Мой роман', { hasNotes: true }));
    await choose('Роман.docx');
    expect(text()).toContain('Сноски посчитаны');
    await type('400000');
    expect(text()).not.toContain('Сноски посчитаны');
  });

  it('файл показывает свои главы, свой текст и предлагает сохранить книгу', async () => {
    await choose('Роман.docx');
    expect(answer()).toContain('2 авторских листа');
    expect(text()).toContain('Мой роман');
    expect(text()).toContain('Текст первой');
    await click('Вторая');
    expect(text()).toContain('Текст второй');
    expect(text()).not.toContain('Лето Маркис');
    expect(button('Сохранить как книгу')).toBeDefined();
  });

  it('нечитаемый файл называет причину и не убирает прежнюю рукопись', async () => {
    await choose('Роман.docx');
    measure.mockRejectedValueOnce(new Error('В файле не найден текст.'));
    await choose('Пустой.docx');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('В файле не найден текст.');
    expect(text()).toContain('Мой роман');
  });

  it('из двух файлов подряд побеждает последний, даже если первый читался дольше', async () => {
    let slow!: (m: MeasuredManuscript) => void;
    measure.mockReturnValueOnce(new Promise((r) => { slow = r; }));
    await choose('Долгий.docx');
    measure.mockResolvedValueOnce(manuscript('Быстрый'));
    await choose('Быстрый.docx');
    await act(async () => { slow(manuscript('Долгий')); });
    expect(text()).toContain('Быстрый');
    expect(text()).not.toContain('Долгий');
  });

  it('сохранение кладёт исходный файл в браузер и ведёт на регистрацию', async () => {
    await choose('Роман.docx');
    await click('Сохранить как книгу');
    expect(save.mock.calls[0][0].name).toBe('Роман.docx');
    expect(host.querySelector('#where')?.textContent).toBe('/login?tab=signup');
  });

  it('о Pro для FB2 и EPUB предупреждает до регистрации', async () => {
    measure.mockResolvedValueOnce(manuscript('Мой роман', { needsPro: true }));
    await choose('Роман.fb2');
    await click('Сохранить как книгу');
    expect(text()).toContain('входит в Pro');
    expect(save).not.toHaveBeenCalled();
    await click('Продолжить');
    expect(save).toHaveBeenCalledOnce();
  });

  it('если браузер не даёт сохранить файл, говорит об этом до регистрации', async () => {
    save.mockResolvedValueOnce(false);
    await choose('Роман.docx');
    await click('Сохранить как книгу');
    expect(text()).toContain('выбрать файл ещё раз');
    expect(host.querySelector('#where')?.textContent).toBe('/');
  });

  it('длинный список глав раскрывается целиком', async () => {
    measure.mockResolvedValueOnce(manuscript('Мой роман', {
      chapters: Array.from({ length: 24 }, (_, i) => ({ title: `Номер ${i + 1}`, html: '<p>.</p>', chars: 10, words: 1 })),
    }));
    await choose('Роман.docx');
    expect(host.querySelectorAll('.asheet__chapter')).toHaveLength(10);
    await click('Все главы: 24');
    expect(host.querySelectorAll('.asheet__chapter')).toHaveLength(24);
  });

  it('в цели Метрики не попадают имя файла и текст', async () => {
    await type('1000');
    await type('10000');
    await choose('Тайна.docx');
    await click('Сохранить как книгу');
    expect(trackGoal.mock.calls).toEqual([['calc_count'], ['calc_file_open'], ['calc_save_click']]);
  });
});
