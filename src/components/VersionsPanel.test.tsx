// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

let ownerPlan: 'paid' | 'free' | 'unknown' | null = null;
let ownPro = false;
let isOwner = true;
let hasNamed = true;
let emergency: string[] = [];
let unlabeled = false;
let autos: Array<{ id: string; trigger: string; created_at: string; word_count: number }> = [];
let modalProps: { version: { id: string } | null; onRestored: (content: string) => void } | null = null;
let confirmProps: { open: boolean; message: string; onConfirm: () => Promise<void> };
const createNamed = vi.fn<(content: string, label: string) => Promise<void>>();
const removeVersion = vi.fn<(id: string) => Promise<void>>();
const version = (id: string, label: string) =>
  ({ id, chapter_id: 'c1', user_id: 'me', word_count: 5, label, trigger: 'manual', created_at: '2026-12-01T10:00:00Z' });

vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ ownerPlan, isOwner }) }));
vi.mock('../lib/useUserDisplay', () => ({ useUserDisplay: () => ({ isPro: ownPro }) }));
vi.mock('../lib/useVersionMutations', () => ({ useVersionMutations: () => ({ createNamed, remove: removeVersion }) }));
vi.mock('../lib/queries', () => ({
  useChapterVersions: () => ({
    isLoading: false,
    data: [
      ...(hasNamed ? [version('v1', 'Моя редакция')] : []),
      ...(unlabeled ? [{ ...version('u1', ''), label: null }] : []),
      ...autos.map((a) => ({ ...version(a.id, ''), label: null, ...a })),
      ...emergency.map((label, i) => version(`e${i}`, label)),
    ],
  }),
}));
vi.mock('./VersionModal', () => ({ VersionModal: (p: NonNullable<typeof modalProps>) => { modalProps = p; return null; } }));
vi.mock('./ConfirmDialog', () => ({ ConfirmDialog: (p: typeof confirmProps) => { confirmProps = p; return null; } }));

import { VersionsPanel } from './VersionsPanel';

let root: Root | null = null;
let el: HTMLElement;

function mount(isPro: boolean) {
  el = document.createElement('div');
  root = createRoot(el);
  act(() => {
    root!.render(createElement(VersionsPanel, { chapterId: 'c1', bookId: 'b1', userId: 'me', currentContent: '', isPro }));
  });
  return el.textContent ?? '';
}

beforeEach(() => { ownerPlan = null; isOwner = true; ownPro = false; hasNamed = true; emergency = []; unlabeled = false; autos = []; modalProps = null; });
afterEach(() => act(() => root?.unmount()));

describe('VersionsPanel: тариф книги', () => {
  it('своя бесплатная книга: именованные скрыты, предлагается Pro', () => {
    const text = mount(false);
    expect(text).not.toContain('Моя редакция');
    expect(text).toContain('В Pro можно сохранить вариант перед большой правкой под своим названием, а автокопии держатся 30 дней.');
    expect(el.querySelector('.chip')).not.toBeNull();
  });

  it('чужая бесплатная книга: вместо предложения купить — тариф владельца', () => {
    ownerPlan = 'free';
    const text = mount(false);
    expect(text).toContain('Хранятся последние 10 копий: действует тариф владельца книги.');
    expect(text).not.toContain('30 дней истории');
    expect(text).not.toContain('+ Сохранить текущую версию');
    // Чип «Pro» и пустой раздел читались бы как предложение купить.
    expect(el.querySelector('.chip')).toBeNull();
    expect(text).not.toContain('Именованные версии');
  });

  it('тариф владельца неизвестен: про него и про 10 копий ничего не утверждаем', () => {
    ownerPlan = 'unknown';
    const text = mount(false);
    expect(text).not.toContain('тариф владельца');
    expect(text).not.toContain('последние 10 копий');
    expect(el.querySelector('.chip')).toBeNull();
  });

  it('платный соавтор в бесплатной книге без именованных версий не видит чип «Pro»', () => {
    ownerPlan = 'free';
    ownPro = true;
    hasNamed = false;
    const text = mount(false);
    expect(el.querySelector('.chip')).toBeNull();
    expect(text).not.toContain('Именованные версии');
  });

  it('платный соавтор в бесплатной книге видит имеющиеся именованные, но новых не создаёт', () => {
    ownerPlan = 'free';
    isOwner = false;
    ownPro = true;
    const text = mount(false);
    expect(text).toContain('Моя редакция');
    expect(text).not.toContain('+ Сохранить текущую версию');
    expect(el.querySelector('[aria-label="Удалить версию"]')).toBeNull();
  });

  it('платная книга: именованные видны и создаются, предложения Pro нет', () => {
    ownerPlan = 'paid';
    const text = mount(true);
    expect(text).toContain('Моя редакция');
    expect(text).toContain('+ Сохранить текущую версию');
    expect(text).not.toContain('последние 10 копий');
  });
});

describe('VersionsPanel: форма названия закрылась', () => {
  const button = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;

  it('повтор удался: «Не удалось сохранить версию» больше не висит', async () => {
    mount(true);
    act(() => button('+ Сохранить текущую версию').click());
    const input = el.querySelector<HTMLInputElement>('[aria-label="Название версии"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Черновик 1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    createNamed.mockRejectedValueOnce(new Error('internal error'));
    await act(async () => button('Сохранить').click());
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    createNamed.mockResolvedValueOnce(undefined);
    await act(async () => button('Сохранить').click());
    expect(createNamed).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    ['Сохранить', true], ['Отмена', true], ['Отмена', false],
  ])('«%s», начата из текста: %s', async (how, fromText) => {
    mount(true);
    document.body.appendChild(el);
    const editor = document.body.appendChild(document.createElement('div'));
    editor.setAttribute('contenteditable', 'true');
    editor.tabIndex = 0;
    const open = button('+ Сохранить текущую версию');
    (fromText ? editor : open).focus();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    act(() => { open.dispatchEvent(down); open.click(); });
    expect(down.defaultPrevented).toBe(true);

    const input = el.querySelector<HTMLInputElement>('[aria-label="Название версии"]')!;
    expect(document.activeElement).toBe(input);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Черновик');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { button(how).focus(); button(how).click(); });
    expect(el.querySelector('[aria-label="Название версии"]')).toBeNull();
    expect(document.activeElement).toBe(fromText ? editor : button('+ Сохранить текущую версию'));
    editor.remove();
    el.remove();
  });
});

describe('VersionsPanel: копии разных лет', () => {
  const year = new Date().getFullYear() - 1;
  const at = (y: number) => new Date(y, 5, 3, 12).toISOString();

  it('одно число разных лет — разные группы, у прошлых лет назван год', () => {
    autos = [
      { id: 'a1', trigger: 'timer', created_at: at(year), word_count: 900 },
      { id: 'a2', trigger: 'timer', created_at: at(year - 1), word_count: 400 },
    ];
    const text = mount(true);
    expect(text).toContain(`3 июня ${year}`);
    expect(text).toContain(`3 июня ${year - 1}`);
  });
});

// L-13: уведомление отсылает за спасённым текстом в «Версии» — он должен там быть на любом тарифе.
describe('VersionsPanel: аварийные копии', () => {
  const COPIES = ['Из другого окна · 10:15', 'Несохранённый черновик · 10:20'];
  beforeEach(() => { emergency = COPIES; });

  it.each([[null], ['free'], ['unknown']] as const)('бесплатная книга (%s): открываются, но не удаляются', (plan) => {
    ownerPlan = plan;
    const text = mount(false);
    expect(text).toContain('Аварийные копии');
    for (const label of COPIES) {
      expect(el.querySelector(`[aria-label="Открыть версию: ${label}"]`)).not.toBeNull();
    }
    expect(text).not.toContain('Моя редакция');
    expect(el.querySelector('[aria-label="Удалить версию"]')).toBeNull();
  });

  it('платная книга: лежат вместе с именованными, отдельного раздела нет', () => {
    ownerPlan = 'paid';
    const text = mount(true);
    expect(text).toContain(COPIES[0]);
    expect(text).toContain('Моя редакция');
    expect(text).not.toContain('Аварийные копии');
  });
});

describe('VersionsPanel: подписи копий', () => {
  it('копия без названия, сделанная вручную, — это точка отмены перед откатом', () => {
    hasNamed = false;
    unlabeled = true;
    const text = mount(true);
    expect(text).toContain('перед откатом');
    expect(text).not.toContain('вручную');
  });
});

// B-56: снимки одной минуты различимы до открытия, в том числе по доступному имени кнопки.
describe('VersionsPanel: различимые снимки', () => {
  beforeEach(() => { hasNamed = false; });
  const cards = () => Array.from(el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Открыть версию"]'));

  it('два снимка одной минуты различаются секундой, причиной и объёмом', () => {
    autos = [
      { id: 'a1', trigger: 'chapter_switch', created_at: '2026-12-01T10:00:42Z', word_count: 120 },
      { id: 'a2', trigger: 'beforeunload', created_at: '2026-12-01T10:00:05Z', word_count: 118 },
    ];
    mount(true);
    const labels = cards().map((b) => b.getAttribute('aria-label')!);
    expect(new Set(labels).size).toBe(2);
    expect(labels[0]).toMatch(/\d\d:\d\d:42/);
    expect(labels[0]).toContain('смена главы');
    expect(labels[0]).toContain('120 сл.');
    expect(labels[1]).toMatch(/\d\d:\d\d:05/);
    expect(labels[1]).toContain('при закрытии');
    // На экране секунда тоже видна.
    expect(cards()[0].textContent).toMatch(/\d\d:\d\d:42/);
  });

  it('снимок, один в своей минуте, показан без секунд', () => {
    autos = [
      { id: 'a1', trigger: 'timer', created_at: '2026-12-01T10:00:42Z', word_count: 120 },
      { id: 'a2', trigger: 'timer', created_at: '2026-12-01T11:30:05Z', word_count: 118 },
    ];
    mount(true);
    for (const b of cards()) expect(b.textContent).not.toMatch(/\d\d:\d\d:\d\d/);
    expect(cards()[0].getAttribute('aria-label')).toContain('каждые 30 мин');
  });

  it('подсказка о копиях упоминает и восстановление', () => {
    expect(mount(true)).toContain('перед восстановлением');
    act(() => root!.unmount());
    expect(mount(false)).toContain('перед восстановлением');
  });
});

describe('VersionsPanel: после отката есть путь к прежнему тексту', () => {
  beforeEach(() => { hasNamed = false; });

  it('показывает «Открыть предыдущий текст» и открывает снимок «перед откатом»', () => {
    autos = [
      { id: 'old', trigger: 'timer', created_at: '2026-12-01T09:00:00Z', word_count: 50 },
      { id: 'before', trigger: 'manual', created_at: '2026-12-01T10:00:00Z', word_count: 120 },
    ];
    mount(true);
    expect(el.textContent).not.toContain('Открыть предыдущий текст');
    act(() => modalProps!.onRestored('<p>Новый</p>'));
    const open = Array.from(el.querySelectorAll('button')).find((b) => b.textContent === 'Открыть предыдущий текст')!;
    expect(open).toBeTruthy();
    act(() => open.click());
    expect(modalProps!.version!.id).toBe('before');
  });
});

describe('VersionsPanel: кто удаляет версии', () => {
  const deleteButtons = () => el.querySelectorAll('[aria-label="Удалить версию"]').length;

  // Именованная, автокопия и аварийная: у каждой своя кнопка.
  const allKinds = () => {
    autos = [{ id: 'a1', trigger: 'timer', created_at: '2026-12-01T09:00:00Z', word_count: 50 }];
    emergency = ['Из другого окна · 01.12'];
  };

  it('в своей книге кнопка есть у каждой копии', () => {
    allKinds();
    mount(true);
    expect(deleteButtons()).toBe(3);
  });

  it('вопрос называет копию: именованную — по имени, автокопию — по дню, времени и объёму', () => {
    allKinds();
    mount(true);
    const ask = (i: number) => {
      act(() => el.querySelectorAll<HTMLButtonElement>('[aria-label="Удалить версию"]')[i].click());
      return confirmProps.message;
    };
    const time = new Date(autos[0].created_at).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
    expect(ask(0)).toContain('Удалить версию «Моя редакция»?');
    expect(ask(2)).toContain(`Удалить копию главы: 1 декабря, ${time}, 50 слов?`);
  });

  it('сбой удаления: подтверждение не закрывается и получает ошибку, успех закрывает', async () => {
    mount(true);
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Удалить версию"]')!.click());
    expect(confirmProps.open).toBe(true);

    removeVersion.mockRejectedValueOnce(new Error('boom'));
    await act(async () => { await expect(confirmProps.onConfirm()).rejects.toThrow('boom'); });
    expect(confirmProps.open).toBe(true);

    removeVersion.mockResolvedValueOnce(undefined);
    await act(async () => { await confirmProps.onConfirm(); });
    expect(removeVersion).toHaveBeenLastCalledWith('v1');
    expect(confirmProps.open).toBe(false);
  });

  it('пока неизвестно, чья книга, кнопки нет', () => {
    isOwner = false;
    mount(true);
    expect(deleteButtons()).toBe(0);
  });

  it.each(['paid', 'free', 'unknown'] as const)('в чужой книге (тариф %s) кнопки нет: удаляет только владелец', (plan) => {
    ownerPlan = plan;
    isOwner = false;
    ownPro = true;
    allKinds();
    mount(true);
    expect(el.textContent).toContain('Моя редакция');
    expect(deleteButtons()).toBe(0);
  });
});
