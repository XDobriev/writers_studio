// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EditBookModal, type EditBookModalProps } from './EditBookModal';
import type { Book } from '../lib/supabase';

let root: Root | null = null;
const mockOnClose = vi.fn();
const mockOnSave = vi.fn();
const mockOnDelete = vi.fn();

const MOCK_BOOK: Book = {
  id: 'b-edit-1',
  user_id: 'u-1',
  title: 'Старое название',
  author: 'Иван Автор',
  genre: 'Фэнтези',
  genres: ['Фэнтези'],
  goal: 60000,
  words: 15000,
  cover: '#7c1d1d',
  daily_goal: 0,
  imported_words: 0, is_sample: false,
  map_bg_url: null,
  map_template: null,
  series_id: null,
  series_order: null,
  share_token: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function mount(props: Partial<EditBookModalProps> = {}, isOpen = true) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      createElement(EditBookModal, {
        isOpen,
        onClose: mockOnClose,
        book: MOCK_BOOK,
        onSave: mockOnSave,
        onDelete: mockOnDelete,
        ...props,
      }),
    );
  });
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('EditBookModal', () => {
  const type = (input: HTMLInputElement, value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const escape = () => act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!;

  it('не рендерится при isOpen=false', () => {
    const container = mount({}, false);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('рендерит поля с данными книги и шапкой паспорта', () => {
    const container = mount();
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Паспорт книги');

    const titleInput = container.querySelector('#edit-book-title') as HTMLInputElement;
    expect(titleInput).not.toBeNull();
    expect(titleInput.value).toBe('Старое название');

    const authorInput = container.querySelector('#edit-book-author') as HTMLInputElement;
    expect(authorInput).not.toBeNull();
    expect(authorInput.value).toBe('Иван Автор');

    const goalInput = container.querySelector('#edit-book-goal') as HTMLInputElement;
    expect(goalInput).not.toBeNull();
    expect(goalInput.value).toBe('60000');
  });

  it('своя обложка ещё загружается: сохранить нельзя ни кнопкой, ни Enter, потом сохраняется с ней', async () => {
    let uploaded!: (url: string) => void;
    const container = mount({ onUploadCover: () => new Promise((resolve) => { uploaded = resolve; }) });
    const save = () => container.querySelector<HTMLButtonElement>('.fork-modal-footer-actions .btn--primary')!;
    const file = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(file, 'files', { value: [new File(['x'], 'cover.png', { type: 'image/png' })] });
    await act(async () => { file.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(save().disabled).toBe(true);
    expect(save().textContent).toBe('Загружаем обложку…');
    await act(async () => { container.querySelector('#edit-book-title')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(mockOnSave).not.toHaveBeenCalled();
    await act(async () => { uploaded('https://example.com/cover.webp'); });
    await act(async () => { save().click(); });
    expect(mockOnSave).toHaveBeenCalledWith(expect.objectContaining({ cover: 'https://example.com/cover.webp' }));
  });

  it('сохраняет обновлённые поля при нажатии «Сохранить»', async () => {
    const container = mount();

    const titleInput = container.querySelector('#edit-book-title') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Новое название');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Сохранить'));
    expect(saveBtn).toBeDefined();

    await act(async () => {
      saveBtn?.click();
    });

    expect(mockOnSave).toHaveBeenCalledWith({ title: 'Новое название' });
  });

  // B-71: книга без обложки, автора и цели, жанр — только в старом поле genre.
  const BARE_BOOK: Book = { ...MOCK_BOOK, cover: '', author: null, goal: 0, genres: null as unknown as string[] };

  it('сохраняются только поля, которые правил автор: обложка по умолчанию книге не ставится', async () => {
    const container = mount({ book: BARE_BOOK });
    expect(container.querySelector('.cover-swatch[aria-pressed="true"]')).toBeNull();
    type(container.querySelector('#edit-book-title') as HTMLInputElement, 'Другое название');
    await act(async () => { button('Сохранить').click(); });
    expect(mockOnSave).toHaveBeenCalledWith({ title: 'Другое название' });
  });

  it('выбранная автором обложка сохраняется, и больше ничего', async () => {
    mount({ book: BARE_BOOK });
    act(() => { document.querySelector<HTMLButtonElement>('[aria-label="Обложка 1"]')!.click(); });
    await act(async () => { button('Сохранить').click(); });
    expect(mockOnSave).toHaveBeenCalledWith({ cover: '#7c1d1d' });
  });

  it('ничего не поменяли: «Сохранить» просто закрывает окно', async () => {
    mount({ book: BARE_BOOK });
    await act(async () => { button('Сохранить').click(); });
    expect(mockOnSave).not.toHaveBeenCalled();
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it('свои жанры не меняются от того, что автор прошёл через их поле', async () => {
    const container = mount({ book: { ...MOCK_BOOK, genres: ['Киберпанк', 'Фэнтези', 'Соларпанк'] } });
    const own = container.querySelector<HTMLInputElement>('[aria-label="Свой жанр"]')!;
    expect(document.activeElement).not.toBe(own);
    act(() => { own.focus(); own.blur(); });
    await act(async () => { button('Сохранить').click(); });
    expect(mockOnSave).not.toHaveBeenCalled();
    type(own, 'Стимпанк');
    act(() => { own.focus(); own.blur(); });
    await act(async () => { button('Сохранить').click(); });
    expect(mockOnSave).toHaveBeenCalledWith({ genres: ['Стимпанк', 'Фэнтези', 'Соларпанк'] });
  });

  it('цель «70.000» сохраняется как 70 000 слов, а не 70', async () => {
    const container = mount();
    const goal = container.querySelector<HTMLInputElement>('#edit-book-goal')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(goal, '70.000');
      goal.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(goal.value).toBe('70000');
    await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Сохранить'))!.click(); });
    expect(mockOnSave).toHaveBeenCalledWith(expect.objectContaining({ goal: 70000 }));
  });

  it('обложка не загрузилась: причина по-русски рядом с обложкой, выбор цвета её убирает', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    mount({ onUploadCover: vi.fn().mockRejectedValue(new Error('The source image could not be decoded.')) });
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'cover.png', { type: 'image/png' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    const alert = document.querySelector('[role=alert]');
    expect(alert?.textContent).toContain('Обложка не загрузилась');
    expect(alert?.closest('.cover-picker')).not.toBeNull();
    // Иначе на телефоне сообщение осталось бы под кнопками окна.
    expect(scrolled).toHaveBeenCalled();

    act(() => { document.querySelector<HTMLButtonElement>('[aria-label="Обложка 2"]')!.click(); });
    expect(document.querySelector('[role=alert]')).toBeNull();
  });

  it.each([
    [{ message: 'TypeError: Failed to fetch' }, 'Нет соединения с сервером'],
    [{ code: '42501', message: 'new row violates row-level security policy' }, 'Нет доступа к этим данным'],
    [new Error('internal error'), 'Не удалось сохранить изменения. Попробуйте ещё раз.'],
  ])('паспорт не сохранился: окно называет причину по-русски (%o)', async (failure, text) => {
    mockOnSave.mockRejectedValueOnce(failure);
    mount();
    type(document.querySelector<HTMLInputElement>('#edit-book-title')!, 'Новое название');
    const save = button('Сохранить');
    await act(async () => { save.click(); });
    // в закреплённой части у кнопок, иначе после прокрутки его не видно
    expect(document.querySelector('.fork-modal-footer [role=alert]')?.textContent).toContain(text);
    expect(save.disabled).toBe(false);
  });

  it('Esc с несохранёнными правками сначала спрашивает', async () => {
    const container = mount();
    const title = container.querySelector('#edit-book-title') as HTMLInputElement;
    type(title, 'Новое название');
    escape();
    expect(mockOnClose).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('Закрыть без сохранения?');
    escape();
    expect(mockOnClose).not.toHaveBeenCalled();
    expect(title.value).toBe('Новое название');
    escape();
    await act(async () => { button('Не сохранять').click(); });
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it('без правок, с возвращённым прежним текстом и по «Отмена» закрывается сразу', () => {
    const container = mount();
    escape();
    expect(mockOnClose).toHaveBeenCalledTimes(1);
    const title = container.querySelector('#edit-book-title') as HTMLInputElement;
    type(title, 'Другое');
    type(title, 'Старое название');
    escape();
    expect(mockOnClose).toHaveBeenCalledTimes(2);
    type(title, 'Другое');
    act(() => button('Отмена').click());
    expect(mockOnClose).toHaveBeenCalledTimes(3);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('вызывает onDelete при нажатии «Удалить книгу»', () => {
    const container = mount();
    const deleteBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Удалить книгу'));
    expect(deleteBtn).toBeDefined();

    act(() => {
      deleteBtn?.click();
    });

    expect(mockOnDelete).toHaveBeenCalledTimes(1);
  });

  it('инициализирует поля, когда book загружается асинхронно после открытия', () => {
    // Монтируем сначала без книги
    const container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        createElement(EditBookModal, {
          isOpen: true,
          onClose: mockOnClose,
          book: null,
          onSave: mockOnSave,
        }),
      );
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    // Теперь книга загрузилась
    act(() => {
      root!.render(
        createElement(EditBookModal, {
          isOpen: true,
          onClose: mockOnClose,
          book: MOCK_BOOK,
          onSave: mockOnSave,
        }),
      );
    });

    const titleInput = container.querySelector('#edit-book-title') as HTMLInputElement;
    expect(titleInput).not.toBeNull();
    expect(titleInput.value).toBe('Старое название');
  });

  it('не сбрасывает введенный пользователем текст при повторном рендере той же книги', () => {
    const container = mount();
    const titleInput = container.querySelector('#edit-book-title') as HTMLInputElement;

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Черновые правки пользователя');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(titleInput.value).toBe('Черновые правки пользователя');

    // Перерендериваем компонент с новым объектом книги с тем же id
    act(() => {
      root!.render(
        createElement(EditBookModal, {
          isOpen: true,
          onClose: mockOnClose,
          book: { ...MOCK_BOOK },
          onSave: mockOnSave,
        }),
      );
    });

    const updatedTitleInput = container.querySelector('#edit-book-title') as HTMLInputElement;
    expect(updatedTitleInput.value).toBe('Черновые правки пользователя');
  });
});
