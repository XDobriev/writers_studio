// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

let signedIn = true;
vi.mock('../lib/auth', () => ({ useAuth: () => ({ session: signedIn ? { user: { id: 'u1' } } : null }) }));

import { LostTextNotice } from './LostTextNotice';
import { clearAllDrafts, keepLostText, listLostTexts } from '../lib/chapterDrafts';

let root: Root;
const writeText = vi.fn();

const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name) as HTMLButtonElement;
const click = (name: string) => act(async () => { button(name).click(); });

const render = () => act(() => { root.render(createElement(LostTextNotice)); });
const lose = (id: string, title: string) => act(() => {
  keepLostText({ id, bookId: 'b1', kind: 'chapter', title, content: '<p>Первый абзац</p><p>Второй</p>' });
});

beforeEach(() => {
  signedIn = true;
  clearAllDrafts();
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

describe('LostTextNotice', () => {
  it('называет причину и даёт скопировать текст по абзацам', async () => {
    render();
    expect(document.body.textContent).toBe('');

    lose('c1', 'Глава 3');
    expect(document.body.textContent).toContain('вас убрали из соавторов или книгу удалили');
    expect(document.body.textContent).toContain('главы «Глава 3»');

    await click('Забрать текст');
    expect(document.querySelector('textarea')!.value).toBe('Первый абзац\n\nВторой');

    await click('Скопировать');
    expect(writeText).toHaveBeenCalledWith('Первый абзац\n\nВторой');
    expect(document.body.textContent).toContain('Скопировано');
    expect(listLostTexts()).toHaveLength(1);
  });

  it('буфер обмена недоступен: просит скопировать вручную', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    render();
    lose('c1', 'Глава 3');
    await click('Забрать текст');
    await click('Скопировать');
    expect(document.body.textContent).toContain('Не удалось скопировать');
  });

  it('убирает копию только после подтверждения и показывает следующую', async () => {
    render();
    lose('c1', 'Глава 3');
    lose('c2', 'Глава 4');
    expect(document.body.textContent).toContain('и ещё 1');

    await click('Забрать текст');
    await click('Удалить с устройства');
    expect(listLostTexts()).toHaveLength(2);
    await click('Удалить');

    expect(listLostTexts().map((t) => t.id)).toEqual(['c2']);
    expect(document.body.textContent).toContain('«Глава 4»');
  });

  it.each([
    ['note', 'заметки'],
    ['character', 'персонажа'],
    ['event', 'события'],
  ] as const)('называет, чей это текст: %s', (kind, word) => {
    render();
    act(() => { keepLostText({ id: 'x1', bookId: 'b1', kind, title: 'Имя', content: '<p>Текст</p>' }); });
    expect(document.body.textContent).toContain(`${word} «Имя»`);
  });

  it.each([
    ['character', 'персонажа'],
    ['event', 'события'],
  ] as const)('имя неизвестно (%s): не выдаёт за безымянного', (kind, word) => {
    render();
    act(() => { keepLostText({ id: 'x1', bookId: 'b1', kind, title: '', content: '<p>Текст</p>' }); });
    expect(document.body.textContent).toContain(`текст ${word} остался`);
  });

  // Вторая вкладка — второй экземпляр модуля поверх того же localStorage.
  const otherTab = async () => {
    vi.resetModules();
    return import('../lib/chapterDrafts');
  };
  const chapter = (content: string) => ({ id: 'c1', bookId: 'b1', kind: 'chapter' as const, title: 'Глава 3', content });
  const contents = () => listLostTexts().map((t) => t.content).sort();

  it('в двух вкладках разный текст одной главы: сохраняются оба, удаляются по одному', async () => {
    render();
    const second = await otherTab();
    act(() => { keepLostText(chapter('<p>Из первой вкладки</p>')); });
    act(() => { second.keepLostText(chapter('<p>Из второй вкладки</p>')); });
    // Повтор из той же вкладки обновляет свою копию, а не плодит новую.
    act(() => { second.keepLostText(chapter('<p>Из второй вкладки, исправлено</p>')); });

    expect(contents()).toEqual(['<p>Из второй вкладки, исправлено</p>', '<p>Из первой вкладки</p>']);

    await click('Забрать текст');
    await click('Удалить с устройства');
    await click('Удалить');
    expect(listLostTexts()).toHaveLength(1);
  });

  it('другая вкладка дописала тот же текст: остаётся одна, более полная копия', async () => {
    const second = await otherTab();
    keepLostText(chapter('<p>Начало.</p>'));
    second.keepLostText(chapter('<p>Начало. Продолжение.</p>'));

    expect(contents()).toEqual(['<p>Начало. Продолжение.</p>']);
  });

  it('без входа в аккаунт чужой текст не показывается', () => {
    signedIn = false;
    render();
    lose('c1', 'Глава 3');
    expect(document.body.textContent).toBe('');
  });
});
