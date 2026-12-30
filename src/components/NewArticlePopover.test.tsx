// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Article } from '../lib/encyclopedia';

const navigate = vi.fn();
const onCreate = vi.fn();
let hooks: { onError: (e: unknown) => void; onPlanLimit: () => void };
let maxArticles = Infinity;
let startTrial: () => void;
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('../lib/auth', () => ({ useAuth: () => ({ user: { id: 'me' } }), translateAuthError: (m: string) => m }));
vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/useBookEntitlements', () => ({ useBookEntitlements: () => ({ limits: { maxArticles }, ownerPlan: null }) }));
vi.mock('../lib/useArticleMutations', () => ({ useArticleMutations: (o: typeof hooks) => { hooks = o; return { onCreate }; } }));
vi.mock('./UpgradePrompt', () => ({
  UpgradePrompt: ({ open, feature, onClose, onTrialActivated }: { open: boolean; feature: string; onClose: () => void; onTrialActivated: () => void }) => {
    startTrial = () => { onTrialActivated(); onClose(); };
    return open ? createElement('div', { className: 'upgrade', onClick: onClose }, feature) : null;
  },
}));
const { NewArticlePopover } = await import('./NewArticlePopover');

const a = (id: string, title: string, patch: Partial<Article> = {}): Article => ({
  id, book_id: 'b1', user_id: 'me', title, aliases: [], category: null, body: '', match_lowercase: true,
  created_at: '', updated_at: '', ...patch,
});
const book = [a('1', 'Синяя папка', { category: 'Улики' }), a('2', 'Губернский архив', { category: 'Архив' })];

let root: Root;
const onClose = vi.fn();
async function open(title = 'Приёмный день', articles = book) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(createElement(NewArticlePopover, {
    bookId: 'b1', articles, title, anchor: { left: 40, top: 100, bottom: 120 }, onClose,
  })));
}
const panel = () => document.querySelector<HTMLElement>('.na-panel');
const field = (label: string) => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!;
const button = (label: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label).at(-1)!;
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const type = (label: string, value: string) => act(async () => {
  const el = field(label);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
const escape = () => act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

beforeEach(() => { vi.clearAllMocks(); maxArticles = Infinity; onCreate.mockReset().mockResolvedValue(a('new', 'x')); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });

describe('форма новой статьи', () => {
  it('создаёт статью с названием, категорией и описанием и закрывается', async () => {
    await open();
    expect(document.activeElement).toBe(field('Описание'));
    await type('Название статьи', ' Приёмные дни ');
    await click(button('Улики'));
    await type('Описание', 'Вторник и четверг. ');
    await click(button('Добавить'));
    expect(onCreate).toHaveBeenCalledWith({ title: 'Приёмные дни', category: 'Улики', body: 'Вторник и четверг.' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+Enter в описании добавляет статью, пустое название — нет (B-73)', async () => {
    await open();
    await type('Описание', 'Вторник');
    const send = () => act(async () => { field('Описание').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })); });
    await type('Название статьи', ' ');
    await send();
    expect(onCreate).not.toHaveBeenCalled();
    await type('Название статьи', 'Приёмный день');
    await send();
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ title: 'Приёмный день', body: 'Вторник' }));
  });

  it('своя категория снимает выбранную, а вписанная «улики» — это уже имеющиеся «Улики»', async () => {
    await open();
    await click(button('Архив'));
    expect(button('Архив').className).toContain('chip--accent');
    await type('Своя категория', 'улики');
    expect(button('Архив').getAttribute('aria-pressed')).toBe('false');
    await click(button('Добавить'));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ category: 'Улики' }));
  });

  it('категория не обязательна, без названия не добавить', async () => {
    await open('Приёмный день', []);
    await type('Название статьи', '  ');
    expect(button('Добавить').disabled).toBe(true);
    await type('Название статьи', 'Опись');
    await click(button('Добавить'));
    expect(onCreate).toHaveBeenCalledWith({ title: 'Опись', category: null, body: '' });
  });

  it('исправленное название занято другой статьёй: двойник не создаётся', async () => {
    await open();
    await type('Название статьи', 'синяя папка');
    expect(panel()!.textContent).toContain('уже есть');
    expect(button('Добавить').disabled).toBe(true);
  });

  it('сбой: причина названа, набранное на месте', async () => {
    onCreate.mockImplementation(async () => { hooks.onError(new Error('Нет доступа')); });
    await open();
    await type('Описание', 'Текст');
    await click(button('Добавить'));
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(field('Описание').value).toBe('Текст');
    expect(button('Добавить').disabled).toBe(false);
  });

  // Отключённая на время запроса кнопка теряет фокус, и Tab уходил за окно.
  const refuseLater = () => {
    let refuse!: () => void;
    onCreate.mockImplementation(() => new Promise<void>((done) => { refuse = () => { hooks.onError(new Error('Нет доступа')); done(); }; }));
    return () => act(async () => refuse());
  };

  it('сбой: фокус не покидает окно и встаёт на «Добавить»', async () => {
    const refuse = refuseLater();
    await open();
    button('Добавить').focus();
    await click(button('Добавить'));
    expect(document.activeElement).toBe(panel());
    await refuse();
    expect(document.activeElement).toBe(button('Добавить'));
  });

  it('сохраняли клавишей Enter из названия: курсор остаётся в нём', async () => {
    const refuse = refuseLater();
    await open();
    field('Название статьи').focus();
    await act(async () => { panel()!.querySelector('form')!.requestSubmit(); });
    expect(document.activeElement).toBe(field('Название статьи'));
    await refuse();
    expect(document.activeElement).toBe(field('Название статьи'));
  });
});

describe('статья уже есть', () => {
  it.each(['Синяя папка', 'Синей папки'])('«%s» — вместо формы её название и переход', async (selected) => {
    await open(selected);
    expect(panel()!.textContent).toContain('Синяя папка');
    expect(panel()!.querySelector('textarea')).toBeNull();
    await click(button('Открыть статью'));
    expect(navigate).toHaveBeenCalledWith('/books/b1/encyclopedia?article=1');
  });

  it('открыть её можно и на исчерпанном лимите', async () => {
    maxArticles = 2;
    await open('Синяя папка');
    expect(document.querySelector('.upgrade')).toBeNull();
    expect(button('Открыть статью')).toBeTruthy();
  });
});

describe('закрытие', () => {
  it('перезагрузка с набранным описанием спрашивает, с пустым — нет', async () => {
    const leave = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
    await open();
    expect(leave()).toBe(false);
    await type('Описание', 'Набрано');
    expect(leave()).toBe(true);
  });

  it('Esc закрывает пустую форму сразу, с описанием — после вопроса', async () => {
    await open();
    await escape();
    expect(onClose).toHaveBeenCalledTimes(1);

    await type('Описание', 'Набрано');
    await escape();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('Закрыть без сохранения?');
    await click(button('Закрыть'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('нажатие мимо окна не теряет описание', async () => {
    await open();
    await type('Описание', 'Набрано');
    await act(async () => { document.querySelector('.na-layer')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Закрыть без сохранения?');
  });
});

describe('лимит бесплатного тарифа', () => {
  it('одиннадцатая статья: предложение Pro вместо формы, закрыли его — закрылось всё', async () => {
    maxArticles = 2;
    await open();
    expect(panel()).toBeNull();
    expect(document.querySelector('.upgrade')!.textContent).toBe('encyclopedia');
    await click(document.querySelector('.upgrade')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('включили пробу — открывается форма', async () => {
    maxArticles = 2;
    await open();
    await act(async () => startTrial());
    expect(panel()!.querySelector('textarea')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('лимит увидел сервер: набранное остаётся', async () => {
    onCreate.mockImplementation(async () => { hooks.onPlanLimit(); });
    await open();
    await type('Описание', 'Текст');
    await click(button('Добавить'));
    expect(document.querySelector('.upgrade')).not.toBeNull();
    await click(document.querySelector('.upgrade')!);
    expect(onClose).not.toHaveBeenCalled();
    expect(field('Описание').value).toBe('Текст');
  });
});

describe('длинное описание', () => {
  // Высота окна, как в браузере, складывается из высоты поля; поле растёт на 20 px за каждую строку.
  const heightOf = (el: Element) => {
    const area = el.matches('textarea') ? el as HTMLTextAreaElement : el.querySelector('textarea');
    return (area?.value.split('\n').length ?? 0) * 20 + (el.matches('textarea') ? 0 : 100);
  };
  let resized: () => void;
  beforeEach(() => {
    vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) { return heightOf(this); });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return { width: 372, height: heightOf(this) } as DOMRect; });
    const seen: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { seen.push(cb); } observe() {} disconnect() {} });
    resized = () => act(() => seen.forEach((cb) => cb()));
    vi.stubGlobal('innerHeight', 400);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const top = () => Number.parseInt(panel()!.style.getPropertyValue('--na-y'), 10);
  const rows = (n: number) => Array(n).fill('строка').join('\n');

  it('поле растёт, а окно под словом сдвигается вверх и остаётся на экране', async () => {
    await open();
    expect(top()).toBe(128);
    await type('Описание', rows(11));
    resized();
    expect(field('Описание').style.height).toBe('220px');
    expect(top() + 320).toBeLessThanOrEqual(400);
  });

  it('окно над словом растёт вверх и слово не закрывает', async () => {
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => root.render(createElement(NewArticlePopover, {
      bookId: 'b1', articles: book, title: 'Паром', anchor: { left: 40, top: 360, bottom: 380 }, onClose,
    })));
    expect(top()).toBe(232);
    await type('Описание', rows(6));
    resized();
    expect(top() + 220).toBe(352);
  });
});
