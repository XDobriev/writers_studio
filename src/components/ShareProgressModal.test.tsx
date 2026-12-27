// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ShareProgressModal } from './ShareProgressModal';
import type { ProgressCardData } from '../lib/progressCard';

let root: Root | null = null;

const dummyData: ProgressCardData = {
  bookTitle: 'Тестовая книга',
  todayWords: 540,
  streak: 3,
  totalWords: 15000,
  goalWords: 1000,
};

function mount(props?: { isOpen?: boolean; onClose?: () => void; data?: ProgressCardData }): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => {
    root!.render(
      createElement(ShareProgressModal, {
        isOpen: props?.isOpen ?? true,
        onClose: props?.onClose ?? vi.fn(),
        data: props?.data ?? dummyData,
      }),
    );
  });
  return el;
}

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
    fillRect: vi.fn(),
    fillText: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    roundRect: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    measureText: vi.fn(() => ({ width: 50 })),
  })) as any;
});

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('ShareProgressModal', () => {
  it('не рендерит ничего при isOpen: false', () => {
    const el = mount({ isOpen: false });
    expect(el.querySelector('.dialog-scrim')).toBeNull();
  });

  it('рендерит модальное окно и элементы при isOpen: true', () => {
    const el = mount({ isOpen: true });
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
    expect(el.textContent).toContain('Карточка прогресса');
    expect(el.textContent).toContain('Сторис 9:16');
    expect(el.textContent).toContain('Квадрат 1:1');
    expect(el.textContent).toContain('Тёмная');
    expect(el.textContent).toContain('Пергамент');
    expect(el.textContent).toContain('Скачать PNG');
  });

  it('вызывает onClose при клике на крестик закрытия', () => {
    const onClose = vi.fn();
    const el = mount({ isOpen: true, onClose });
    const closeBtn = el.querySelector('button[aria-label="Закрыть окно"]') as HTMLButtonElement;
    expect(closeBtn).not.toBeNull();

    act(() => {
      closeBtn.click();
    });

    expect(onClose).toHaveBeenCalled();
  });

  it('переключает тему и формат без ошибок', () => {
    const el = mount({ isOpen: true });
    const buttons = Array.from(el.querySelectorAll('button'));

    const squareBtn = buttons.find((b) => b.textContent?.includes('Квадрат 1:1'));
    expect(squareBtn).toBeDefined();
    act(() => {
      squareBtn?.click();
    });

    const paperBtn = buttons.find((b) => b.textContent?.includes('Пергамент'));
    expect(paperBtn).toBeDefined();
    act(() => {
      paperBtn?.click();
    });

    const pressed = Array.from(el.querySelectorAll('[aria-pressed="true"]')).map((b) => b.textContent);
    expect(pressed).toEqual(['🖼 Квадрат 1:1', '📜 Пергамент']);

    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
  });

  describe('браузер не пускает в буфер обмена', () => {
    const press = async (el: HTMLElement, label: string) => {
      const button = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(label))!;
      await act(async () => { button.click(); });
    };
    const status = (el: HTMLElement) => el.querySelector('[role="status"]')!.textContent;

    beforeEach(() => {
      const refuse = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
      vi.stubGlobal('ClipboardItem', class {});
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn(refuse), write: vi.fn(refuse) },
      });
      HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => cb(new Blob(['png']));
      URL.createObjectURL = vi.fn(() => 'blob:card');
      URL.revokeObjectURL = vi.fn();
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, 'clipboard');
    });

    it('текст выделен, и сказано скопировать его вручную', async () => {
      const el = mount();
      await press(el, 'Скопировать текст');
      expect(status(el)).toContain('скопируйте его вручную');
      expect(window.getSelection()?.toString()).toContain('Тестовая книга');
      expect(el.textContent).not.toContain('✓ Скопировано');
    });

    it('картинка скачивается, и об этом сказано', async () => {
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      const el = mount();
      await press(el, 'Скопировать картинку');
      expect(click).toHaveBeenCalledTimes(1);
      expect(status(el)).toContain('скачивается файлом');
      click.mockRestore();
    });

    it('удачная повторная попытка убирает сообщение', async () => {
      const el = mount();
      await press(el, 'Скопировать текст');
      vi.mocked(navigator.clipboard.writeText).mockResolvedValue(undefined);
      await press(el, 'Скопировать текст');
      expect(status(el)).toBe('');
      expect(el.textContent).toContain('✓ Скопировано');
    });
  });
});
