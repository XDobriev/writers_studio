// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OnboardingForkModal, type OnboardingForkModalProps } from './OnboardingForkModal';
import * as onboardingLib from '../lib/onboardingTemplates';
import type { Book } from '../lib/supabase';

let root: Root | null = null;
let queryClient: QueryClient;
const mockOnClose = vi.fn();
const mockOnSelectImport = vi.fn();
const mockOnSuccess = vi.fn();
const mockUploadCover = vi.fn();

const MOCK_BOOK: Book = {
  id: 'b-created-1',
  user_id: 'user-123',
  title: 'Тестовая книга',
  author: null,
  genre: null,
  genres: [],
  goal: 70000,
  words: 0,
  cover: null,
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

function mount(props: Partial<OnboardingForkModalProps> = {}, isOpen = true): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  act(() => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(OnboardingForkModal, {
          isOpen,
          onClose: mockOnClose,
          userId: 'user-123',
          onSelectImport: mockOnSelectImport,
          onSuccess: mockOnSuccess,
          onUploadCover: mockUploadCover,
          ...props,
        }),
      ),
    );
  });
  return el;
}

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('OnboardingForkModal', () => {
  beforeEach(() => {
    vi.spyOn(onboardingLib, 'createBookFromLiteraryForm').mockResolvedValue(MOCK_BOOK);
    vi.spyOn(onboardingLib, 'cloneSampleBook').mockResolvedValue({
      ...MOCK_BOOK,
      id: 'b-sample-1',
      title: 'Северный архив',
    });
  });

  it('не рендерится при isOpen=false', () => {
    mount({}, false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('рендерит 3 стартовых сценария при открытии (Шаг 1)', () => {
    mount();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Как вы хотите начать?');
    expect(dialog?.textContent).toContain('Импортировать готовую рукопись');
    expect(dialog?.textContent).toContain('Начать новую книгу');
    expect(dialog?.textContent).toContain('Изучить студию на романе');
  });

  it('клик по карточке импорта вызывает onSelectImport и onClose', () => {
    mount();
    const cards = document.querySelectorAll('.fork-card');
    expect(cards.length).toBe(3);

    act(() => {
      (cards[0] as HTMLElement).click();
    });

    expect(mockOnSelectImport).toHaveBeenCalledTimes(1);
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  it('клик по карточке «Изучить студию» клонирует демо-роман и вызывает onSuccess с книгой', async () => {
    mount();
    const cards = document.querySelectorAll('.fork-card');

    await act(async () => {
      (cards[2] as HTMLElement).click();
    });

    expect(onboardingLib.cloneSampleBook).toHaveBeenCalledWith('user-123');
    expect(mockOnSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'b-sample-1' }));
    expect(mockOnClose).toHaveBeenCalled();
  });

  it('клик по карточке «Начать новую книгу» открывает Шаг 2 с паспортом книги', () => {
    mount();
    const cards = document.querySelectorAll('.fork-card');

    act(() => {
      (cards[1] as HTMLElement).click();
    });

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('Паспорт новой книги');
    expect(document.querySelector('#fork-book-title')).not.toBeNull();
    expect(dialog?.textContent).toContain('Литературная форма');
    expect(dialog?.textContent).toContain('Роман');
    expect(dialog?.textContent).toContain('Повесть');
    expect(dialog?.textContent).toContain('Рассказ');
    expect(dialog?.textContent).toContain('Свободный объём');
    expect(dialog?.textContent).toContain('Жанры');
    expect(dialog?.textContent).toContain('Обложка');
    // Сюжетных схем в «Структуре» пока нет — мастер их не обещает.
    expect(dialog?.textContent).not.toMatch(/Драматургические схемы|Save the Cat/);

    // Кнопка «Назад к вариантам» возвращает на шаг 1
    const backBtn = dialog?.querySelector('button');
    expect(backBtn?.textContent).toContain('Назад к вариантам');
    act(() => {
      backBtn?.click();
    });
    expect(dialog?.textContent).toContain('Как вы хотите начать?');
  });

  it('демо-книга не скопировалась: сообщение в закреплённой части окна, у кнопок', async () => {
    vi.mocked(onboardingLib.cloneSampleBook).mockRejectedValueOnce(new Error('Failed to fetch'));
    mount();
    await act(async () => { (document.querySelectorAll('.fork-card')[2] as HTMLElement).click(); });
    expect(document.querySelector('.fork-modal-footer [role=alert]')?.textContent).toContain('Нет соединения с сервером');
    expect(mockOnClose).not.toHaveBeenCalled();
  });

  it('обложка новой книги не загрузилась из-за сети: окно говорит об этом', async () => {
    mockUploadCover.mockRejectedValueOnce(new Error('Failed to fetch'));
    mount();
    act(() => { (document.querySelectorAll('.fork-card')[1] as HTMLElement).click(); });
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'cover.png', { type: 'image/png' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(document.querySelector('.cover-picker [role=alert]')?.textContent).toContain('Нет соединения с сервером');
  });

  it('обложка ещё загружается: книга не создаётся без неё ни кнопкой, ни Enter', async () => {
    mockUploadCover.mockReturnValueOnce(new Promise(() => {}));
    const el = mount();
    act(() => { [...el.querySelectorAll<HTMLElement>('[role="button"], button')].find((b) => b.textContent?.includes('Начать новую книгу'))!.click(); });
    const title = el.querySelector<HTMLInputElement>('input:not([type="file"])')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Книга с обложкой');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const create = el.querySelector<HTMLButtonElement>('.fork-modal-footer-actions .btn--primary')!;
    expect(create.disabled).toBe(false);
    const file = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(file, 'files', { value: [new File(['x'], 'cover.png', { type: 'image/png' })] });
    await act(async () => { file.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(create.disabled).toBe(true);
    expect(create.textContent).toBe('Загружаем обложку…');
    await act(async () => { title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(onboardingLib.createBookFromLiteraryForm).not.toHaveBeenCalled();
  });

  it('при клике на форму «Повесть» цель по словам обновляется на 30 000', () => {
    mount();
    const cards = document.querySelectorAll('.fork-card');

    act(() => {
      (cards[1] as HTMLElement).click();
    });

    // Находим карточку «Повесть»
    const formCards = Array.from(document.querySelectorAll('[role="radio"]'));
    const novellaCard = formCards.find((c) => c.textContent?.includes('Повесть'));
    expect(novellaCard).toBeDefined();

    act(() => {
      (novellaCard as HTMLElement).click();
    });

    const wordsInput = document.querySelector('#fork-target-words') as HTMLInputElement;
    expect(wordsInput).not.toBeNull();
    expect(wordsInput.value).toBe('30000');

    // Точка между тысячами — не дробь: цель не должна стать 70 слов.
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(wordsInput, '70.000');
      wordsInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(wordsInput.value).toBe('70000');
  });

  it('вписанную автором цель выбор формы не меняет, а стёртую подставляет заново', () => {
    mount();
    act(() => { (document.querySelectorAll('.fork-card')[1] as HTMLElement).click(); });
    const goal = () => document.querySelector('#fork-target-words') as HTMLInputElement;
    const type = (text: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(goal(), text);
      goal().dispatchEvent(new Event('input', { bubbles: true }));
    });
    const card = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((c) => c.textContent?.includes(name))!;

    type('45000');
    act(() => { card('Повесть').click(); });
    expect(goal().value).toBe('45000');
    expect(card('Повесть').getAttribute('aria-checked')).toBe('true');
    act(() => { card('Рассказ').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(goal().value).toBe('45000');

    type('');
    act(() => { card('Повесть').click(); });
    expect(goal().value).toBe('30000');
  });

  it('отображает секцию переноса серии только при наличии books', () => {
    // 1. Без books секция отсутствует
    mount({ books: [] });
    act(() => {
      (document.querySelectorAll('.fork-card')[1] as HTMLElement).click();
    });
    expect(document.body.textContent).not.toContain('Это продолжение серии');

    // 2. С books секция присутствует
    act(() => root?.unmount());
    document.body.innerHTML = '';
    mount({ books: [MOCK_BOOK] });
    act(() => {
      (document.querySelectorAll('.fork-card')[1] as HTMLElement).click();
    });
    expect(document.body.textContent).toContain('Это продолжение серии');
  });

  it('создает книгу через createBookFromLiteraryForm со всеми параметрами и вызывает onSuccess с книгой', async () => {
    mount({ books: [MOCK_BOOK] });
    const cards = document.querySelectorAll('.fork-card');

    // Переходим на шаг 2
    act(() => {
      (cards[1] as HTMLElement).click();
    });

    // Заполняем название
    const titleInput = document.querySelector('#fork-book-title') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Северный ветер');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Выбираем форму «Повесть»
    const formCards = Array.from(document.querySelectorAll('[role="radio"]'));
    const novellaCard = formCards.find((c) => c.textContent?.includes('Повесть'));
    act(() => {
      (novellaCard as HTMLElement).click();
    });

    // Выбираем жанр (например, Фэнтези)
    const genreButtons = Array.from(document.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Фэнтези') && !b.textContent.includes('('),
    );
    if (genreButtons[0]) {
      act(() => {
        genreButtons[0].click();
      });
    }

    const submitBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Создать книгу и начать'),
    );
    expect(submitBtn).toBeDefined();

    await act(async () => {
      submitBtn?.click();
    });

    expect(onboardingLib.createBookFromLiteraryForm).toHaveBeenCalledWith(
      'user-123',
      expect.objectContaining({
        title: 'Северный ветер',
        formId: 'novella',
        targetWords: 30000,
        genres: expect.arrayContaining(['Фэнтези']),
        cover: expect.any(String),
      }),
    );
    expect(mockOnSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: 'b-created-1' }));
    expect(mockOnClose).toHaveBeenCalled();
  });

  it('нажатие клавиши Escape закрывает модальное окно', () => {
    mount();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  describe('закрытие заполненного паспорта', () => {
    const fillTitle = () => {
      act(() => { (document.querySelectorAll('.fork-card')[1] as HTMLElement).click(); });
      const input = document.querySelector('#fork-book-title') as HTMLInputElement;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Мой роман');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const button = (within: string, text: string) =>
      [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)]
        .find((b) => (b.getAttribute('aria-label') ?? b.textContent) === text)!;
    const pressEscape = () => act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });

    it.each<[string, () => void]>([
      ['Esc', pressEscape],
      ['крестик', () => act(() => button('[role="dialog"]', 'Закрыть').click())],
    ])('%s спрашивает, прежде чем выбросить введённое', async (_, close) => {
      mount();
      fillTitle();

      close();
      expect(mockOnClose).not.toHaveBeenCalled();
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('Закрыть, не создав книгу?');

      await act(async () => button('[role="alertdialog"]', 'Не создавать').click());
      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it('«Отмена» в паспорте закрывает сразу', () => {
      mount();
      fillTitle();
      act(() => button('[role="dialog"]', 'Отмена').click());
      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it('продолжение серии, в котором ничего не меняли, закрывается без вопроса', () => {
      mount({
        books: [MOCK_BOOK],
        initialSeriesTransfer: {
          enabled: true, sourceBookId: MOCK_BOOK.id, characters: true, locationsMap: true, notes: true, timeline: false, encyclopedia: true,
        },
      });
      pressEscape();
      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });
  });

  it('не сбрасывает введённые пользователем данные при изменении initialCover, пока модалка открыта', () => {
    mount({ initialCover: '#7c1d1d' });
    const cards = document.querySelectorAll('.fork-card');
    act(() => {
      (cards[1] as HTMLElement).click();
    });

    const titleInput = document.querySelector('#fork-book-title') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(titleInput, 'Моя начатая книга');
      titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(titleInput.value).toBe('Моя начатая книга');

    // Перерендериваем с новым initialCover, пока isOpen остаётся true
    act(() => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(OnboardingForkModal, {
            isOpen: true,
            onClose: mockOnClose,
            userId: 'user-123',
            onSelectImport: mockOnSelectImport,
            onSuccess: mockOnSuccess,
            initialCover: '#3d4a2e',
          }),
        ),
      );
    });

    const updatedTitleInput = document.querySelector('#fork-book-title') as HTMLInputElement;
    expect(updatedTitleInput).not.toBeNull();
    expect(updatedTitleInput.value).toBe('Моя начатая книга');
  });

  it('рендерит структуру модалки с классами адаптивности и выразительными заголовками', () => {
    mount();
    const panel = document.querySelector('.onboarding-fork-modal');
    expect(panel).not.toBeNull();
    expect(panel?.querySelector('.fork-modal-header')).not.toBeNull();
    expect(panel?.querySelector('.fork-modal-body')).not.toBeNull();
    expect(panel?.querySelector('.fork-modal-footer')).not.toBeNull();
    expect(panel?.querySelector('.fork-modal-footer-actions')).not.toBeNull();

    // Переход на шаг 2
    act(() => {
      (document.querySelectorAll('.fork-card')[1] as HTMLElement).click();
    });
    const labels = panel?.querySelectorAll('.label');
    expect(labels && labels.length).toBeGreaterThan(0);
  });
  it('при лимите тарифа называет причину, а не «Не удалось создать книгу»', async () => {
    vi.spyOn(onboardingLib, 'createBookFromLiteraryForm').mockRejectedValue({ code: 'P0001', message: 'plan_limit' });
    mount();
    act(() => { (document.querySelectorAll('.fork-card')[1] as HTMLElement).click(); });
    const input = document.querySelector('#fork-book-title') as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Мой роман');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submit = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Создать книгу'))!;

    await act(async () => { submit.click(); });

    const text = document.querySelector('[role="dialog"]')?.textContent;
    expect(text).toContain('На бесплатном тарифе одна своя книга');
    expect(text).not.toContain('Не удалось создать книгу');
  });

  it('лимит персонажей при переносе не выдаётся за лимит книг', async () => {
    vi.spyOn(onboardingLib, 'createBookFromLiteraryForm').mockRejectedValue({ code: 'P0001', message: 'plan_limit', details: 'characters' });
    mount();
    act(() => { (document.querySelectorAll('.fork-card')[1] as HTMLElement).click(); });
    const input = document.querySelector('#fork-book-title') as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Том 2');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submit = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Создать книгу'))!;

    await act(async () => { submit.click(); });

    const text = document.querySelector('[role="dialog"]')?.textContent;
    expect(text).toContain('до 3 персонажей, 10 событий и 10 статей энциклопедии');
    expect(text).not.toContain('одна своя книга');
  });

  it('повторное открытие демо на Free объясняет, что демо уже есть', async () => {
    vi.spyOn(onboardingLib, 'cloneSampleBook').mockRejectedValue({ code: 'P0001', message: 'plan_limit' });
    mount();

    await act(async () => { (document.querySelectorAll('.fork-card')[2] as HTMLElement).click(); });

    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Демо-книга у вас уже есть');
  });
});
