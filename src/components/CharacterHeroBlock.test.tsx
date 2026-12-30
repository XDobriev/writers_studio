// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CharacterHeroBlock } from './CharacterHeroBlock';
import { deleteCharacterAvatar, type Character } from '../lib/characters';

vi.mock('../lib/crossrefs', () => ({
  listMatchableCharacters: vi.fn().mockResolvedValue([]),
  loadChapterTexts: vi.fn().mockResolvedValue([]),
}));
vi.mock('../lib/characters', async (original) => ({
  ...(await original<typeof import('../lib/characters')>()),
  deleteCharacterAvatar: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({
  supabase: {},
  ensureAuthReady: vi.fn(),
  storagePathFromPublicUrl: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const baseChar: Character = {
  id: 'char-1',
  book_id: 'book-1',
  user_id: 'user-1',
  name: '',
  role: 'protagonist',
  position: 0,
  created_at: '2026-01-01',
  updated_at: '2026-01-01',
  avatar_url: null,
  aliases: [],
  quote: '',
  age: null,
  appearance: '',
  personality: '',
  interior_life: '',
  exterior_life: '',
  gap: '',
  backstory: '',
  notes: '',
};

let root: Root | null = null;
let el: HTMLDivElement | null = null;
let queryClient: QueryClient | null = null;

async function mount(overrides: Partial<Character> = {}) {
  if (root) {
    act(() => root?.unmount());
    document.body.innerHTML = '';
  }
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  const character = { ...baseChar, ...overrides };
  const onChange = vi.fn();
  const onError = vi.fn();

  const rerender = (next: Character) => act(async () => {
    root?.render(
      <QueryClientProvider client={queryClient!}>
        <CharacterHeroBlock
          character={next}
          bookId="book-1"
          onChange={onChange}
          onError={onError}
        />
      </QueryClientProvider>
    );
  });

  await rerender(character);
  return { character, onChange, onError, rerender };
}

afterEach(() => {
  act(() => root?.unmount());
  queryClient?.clear();
  queryClient = null;
  root = null;
  el = null;
  document.body.innerHTML = '';
});

describe('CharacterHeroBlock — псевдонимы', () => {
  async function typeAlias(value: string) {
    const input = el!.querySelector<HTMLInputElement>('[aria-label="Псевдонимы персонажа"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return input;
  }

  it('ответ о сохранении не стирает следующее имя', async () => {
    const { character, onChange, rerender } = await mount({ aliases: ['Лис'] });
    const input = await typeAlias('Сокол');
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith({ aliases: ['Лис', 'Сокол'] });
    // Список в кэше обновляется до ответа сервера.
    await rerender({ ...character, aliases: ['Лис', 'Сокол'] });

    await typeAlias('След');
    await rerender({ ...character, aliases: ['Лис', 'Сокол'] });
    expect(input.value).toBe('След');
  });

  it('применяет изменившийся список и сбрасывает ввод при смене персонажа', async () => {
    const { character, rerender } = await mount({ aliases: ['Лис'] });
    const input = await typeAlias('След');
    await rerender({ ...character, aliases: ['Лис', 'Сокол'] });

    expect(el!.querySelector('[aria-label="Удалить псевдоним Сокол"]')).not.toBeNull();
    expect(input.value).toBe('След');

    await rerender({ ...character, id: 'char-2', aliases: ['Ветер'] });
    expect(input.value).toBe('');
    expect(el!.querySelector('[aria-label="Удалить псевдоним Сокол"]')).toBeNull();
    expect(el!.querySelector('[aria-label="Удалить псевдоним Ветер"]')).not.toBeNull();
  });

  it('повтор прежнего списка не возвращает удалённый псевдоним', async () => {
    const { character, onChange, rerender } = await mount({ aliases: ['Лис', 'Сокол'] });
    const remove = '[aria-label="Удалить псевдоним Лис"]';
    await act(async () => { el!.querySelector<HTMLButtonElement>(remove)!.click(); });
    await rerender({ ...character, aliases: ['Лис', 'Сокол'] });

    expect(el!.querySelector(remove)).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith({ aliases: ['Сокол'] });
  });
});

describe('CharacterHeroBlock — аватар и заглушка персонажа', () => {
  it('при отсутствии аватара и имени отображает аккуратный силуэт пользователя вместо полос и точек', async () => {
    await mount({ name: '', avatar_url: null });

    const placeholder = el!.querySelector('[data-testid="char-portrait-placeholder"]');
    expect(placeholder).not.toBeNull();
    // Проверяем SVG иконку user (48px)
    const svg = placeholder!.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('width')).toBe('48');
    expect(svg?.getAttribute('height')).toBe('48');

    // Никаких "··" и диагональных полос нет
    expect(el!.textContent).not.toContain('··');
    expect(el!.querySelector('[data-testid="char-portrait-initials"]')).toBeNull();
    expect(el!.innerHTML).not.toContain('repeating-linear-gradient');
  });

  it('при отсутствии аватара, но наличии имени отображает инициалы персонажа', async () => {
    await mount({ name: 'Анна Ахматова', avatar_url: null });

    expect(el!.querySelector('[data-testid="char-portrait-placeholder"]')).toBeNull();
    const initialsEl = el!.querySelector('[data-testid="char-portrait-initials"]');
    expect(initialsEl).not.toBeNull();
    expect(initialsEl?.textContent).toBe('АА');
    expect(el!.innerHTML).not.toContain('repeating-linear-gradient');
  });

  it('при наличии валидного avatar_url рендерит изображение img', async () => {
    await mount({ name: 'Анна', avatar_url: 'https://example.com/avatar.jpg' });

    const img = el!.querySelector<HTMLImageElement>('[data-testid="char-portrait-img"]');
    expect(img).not.toBeNull();
    expect(img?.src).toBe('https://example.com/avatar.jpg');
    expect(el!.querySelector('[data-testid="char-portrait-placeholder"]')).toBeNull();
    expect(el!.querySelector('[data-testid="char-portrait-initials"]')).toBeNull();
  });

  it('при ошибке загрузки изображения (onError) переключается на заглушку', async () => {
    await mount({ name: '', avatar_url: 'https://example.com/broken-avatar.jpg' });

    const img = el!.querySelector<HTMLImageElement>('[data-testid="char-portrait-img"]');
    expect(img).not.toBeNull();

    // Имитируем ошибку загрузки изображения (404 / network error)
    await act(async () => {
      img!.dispatchEvent(new Event('error'));
    });

    // Картинка скрылась, вместо неё появился силуэт
    expect(el!.querySelector('[data-testid="char-portrait-img"]')).toBeNull();
    const placeholder = el!.querySelector('[data-testid="char-portrait-placeholder"]');
    expect(placeholder).not.toBeNull();
    expect(placeholder!.querySelector('svg')).not.toBeNull();
  });

  it('при ошибке загрузки изображения для персонажа с именем переключается на инициалы', async () => {
    await mount({ name: 'Лев Толстой', avatar_url: 'https://example.com/broken-avatar.jpg' });

    const img = el!.querySelector<HTMLImageElement>('[data-testid="char-portrait-img"]');
    expect(img).not.toBeNull();

    await act(async () => {
      img!.dispatchEvent(new Event('error'));
    });

    expect(el!.querySelector('[data-testid="char-portrait-img"]')).toBeNull();
    const initials = el!.querySelector('[data-testid="char-portrait-initials"]');
    expect(initials).not.toBeNull();
    expect(initials?.textContent).toBe('ЛТ');
  });

  it('при смене avatar_url на новый сбрасывает состояние ошибки', async () => {
    const { character, onChange, onError } = await mount({
      name: '',
      avatar_url: 'https://example.com/broken.jpg',
    });

    // Вызываем onError
    const img = el!.querySelector<HTMLImageElement>('[data-testid="char-portrait-img"]');
    await act(async () => {
      img!.dispatchEvent(new Event('error'));
    });
    expect(el!.querySelector('[data-testid="char-portrait-placeholder"]')).not.toBeNull();

    // Проп avatar_url меняется на новый URL
    await act(async () => {
      root?.render(
        <QueryClientProvider client={queryClient!}>
          <CharacterHeroBlock
            character={{ ...character, avatar_url: 'https://example.com/new.jpg' }}
            bookId="book-1"
            onChange={onChange}
            onError={onError}
          />
        </QueryClientProvider>
      );
    });

    const newImg = el!.querySelector<HTMLImageElement>('[data-testid="char-portrait-img"]');
    expect(newImg).not.toBeNull();
    expect(newImg?.src).toBe('https://example.com/new.jpg');
  });

  it('при имени только из пробелов рендерит силуэт, а не точки', async () => {
    await mount({ name: '     ', avatar_url: null });

    const placeholder = el!.querySelector('[data-testid="char-portrait-placeholder"]');
    expect(placeholder).not.toBeNull();
    expect(el!.querySelector('[data-testid="char-portrait-initials"]')).toBeNull();
  });

  it('при isMobile=true добавляет класс char-portrait--mobile для компактных размеров', async () => {
    if (root) {
      act(() => root?.unmount());
      document.body.innerHTML = '';
    }
    el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await act(async () => {
      root?.render(
        <QueryClientProvider client={queryClient!}>
          <CharacterHeroBlock
            character={{ ...baseChar, name: 'Анна' }}
            bookId="book-1"
            onChange={vi.fn()}
            onError={vi.fn()}
            isMobile={true}
          />
        </QueryClientProvider>
      );
    });

    const portrait = el!.querySelector('.char-portrait');
    expect(portrait?.classList.contains('char-portrait--mobile')).toBe(true);
  });

  it('при успешной загрузке onLoad делает картинку полностью видимой (opacity: 1)', async () => {
    await mount({ name: 'Анна', avatar_url: 'https://example.com/avatar.jpg' });

    const img = el!.querySelector<HTMLImageElement>('[data-testid="char-portrait-img"]');
    expect(img).not.toBeNull();
    expect(img!.style.opacity).toBe('0');

    await act(async () => {
      img!.dispatchEvent(new Event('load'));
    });
    expect(img!.style.opacity).toBe('1');
  });

  it('при смене id персонажа сбрасывает состояние ошибки аватара', async () => {
    const { character, onChange, onError } = await mount({
      id: 'char-1',
      avatar_url: 'https://example.com/broken.jpg',
    });

    const img = el!.querySelector<HTMLImageElement>('[data-testid="char-portrait-img"]');
    await act(async () => {
      img!.dispatchEvent(new Event('error'));
    });
    expect(el!.querySelector('[data-testid="char-portrait-placeholder"]')).not.toBeNull();

    await act(async () => {
      root?.render(
        <QueryClientProvider client={queryClient!}>
          <CharacterHeroBlock
            character={{ ...character, id: 'char-2', avatar_url: 'https://example.com/other.jpg' }}
            bookId="book-1"
            onChange={onChange}
            onError={onError}
          />
        </QueryClientProvider>
      );
    });

    expect(el!.querySelector('[data-testid="char-portrait-img"]')).not.toBeNull();
  });
});

describe('CharacterHeroBlock — длинное имя персонажа (B-27)', () => {
  it('имя рендерится в многострочной textarea, переводы строк при вставке заменяются пробелом, Enter завершает ввод', async () => {
    const { onChange } = await mount({ name: 'Александр Константинович Воздвиженский-Серебряный' });
    const field = el!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Имя персонажа"]')!;
    expect(field).not.toBeNull();
    expect(field.value).toBe('Александр Константинович Воздвиженский-Серебряный');
    expect(field.style.overflowWrap).toBe('anywhere');

    const blurSpy = vi.spyOn(field, 'blur');
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(blurSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Анна\nКаренина');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(field.value).toBe('Анна Каренина');
    expect(onChange).toHaveBeenLastCalledWith({ name: 'Анна Каренина' });
  });
});

describe('CharacterHeroBlock — новый герой из открытой карточки', () => {
  it('курсор сразу в имени; у героя с именем фокус не отбирается', async () => {
    const { rerender } = await mount({ id: 'a', name: 'Марта' });
    const name = el!.querySelector('textarea[aria-label="Имя персонажа"]');
    await rerender({ ...baseChar, id: 'b', name: 'Анна' });
    expect(document.activeElement).not.toBe(name);
    await rerender({ ...baseChar, id: 'c', name: '' });
    expect(document.activeElement).toBe(name);
  });
});

describe('CharacterHeroBlock — возраст', () => {
  it('имя стоит раньше роли и возраста', async () => {
    await mount({ name: '', age: null });
    const labels = [...el!.querySelectorAll('textarea, .chip, label')].map((n) => n.getAttribute('aria-label') ?? n.textContent!.trim());
    expect(labels[0]).toBe('Имя персонажа');
    expect(labels.indexOf('Возраст')).toBeGreaterThan(0);
  });

  it('сохраняется числом, а пустое поле снимает возраст', async () => {
    const { onChange } = await mount({ name: 'Марта', age: 25 });
    const input = [...el!.querySelectorAll('label')].find((l) => l.textContent?.includes('Возраст'))!.querySelector('input')!;
    expect(input.value).toBe('25');
    const type = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await type('26 лет');
    expect(onChange).toHaveBeenLastCalledWith({ age: 26 });
    await type('');
    expect(onChange).toHaveBeenLastCalledWith({ age: null });
  });
});

describe('CharacterHeroBlock — удаление портрета', () => {
  const remove = vi.mocked(deleteCharacterAvatar);
  const dialog = () => document.querySelector('[role="alertdialog"]');
  const press = (label: string) => act(async () => {
    [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!.click();
  });
  async function ask() {
    remove.mockReset().mockResolvedValue(undefined);
    const mounted = await mount({ name: 'Анна', avatar_url: 'https://example.com/a.jpg' });
    const upload = vi.spyOn(el!.querySelector<HTMLInputElement>('input[type="file"]')!, 'click');
    await act(async () => { el!.querySelector<HTMLElement>('[aria-label="Удалить портрет"]')!.click(); });
    return { ...mounted, upload };
  }

  it('сначала спрашивает; «Отмена» оставляет портрет и не открывает выбор файла', async () => {
    const { onChange, upload } = await ask();
    expect(remove).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain('Удалить портрет?');
    await press('Отмена');
    expect(remove).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });

  it('после согласия удаляет один раз', async () => {
    const { onChange } = await ask();
    await press('Удалить');
    expect(remove).toHaveBeenCalledExactlyOnceWith('char-1', 'https://example.com/a.jpg');
    expect(onChange).toHaveBeenCalledWith({ avatar_url: null });
  });

  it('сбой виден в окне, портрет на месте', async () => {
    const { onChange } = await ask();
    remove.mockRejectedValueOnce(new Error('Failed to fetch'));
    await press('Удалить');
    expect(dialog()?.querySelector('[role="alert"]')).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});

it('цитату закончили клавишей Escape: фокус на ней же', async () => {
  await mount({ quote: 'Дойду.' });
  const shown = () => el!.querySelector<HTMLElement>('div.char-quote');
  act(() => shown()!.click());
  const field = el!.querySelector<HTMLTextAreaElement>('textarea.char-quote')!;
  expect(document.activeElement).toBe(field);
  act(() => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  expect(shown()).not.toBeNull();
  expect(document.activeElement).toBe(shown());

  act(() => shown()!.click());
  act(() => el!.querySelector<HTMLTextAreaElement>('textarea.char-quote')!.blur()); // щелчок мимо
  expect(document.activeElement).toBe(document.body);
});
