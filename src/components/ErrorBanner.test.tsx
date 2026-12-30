// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ErrorBanner } from './ErrorBanner';

function Page() {
  const [error, setError] = useState(true);
  return <><input />{error && <ErrorBanner message="Сбой" onDismiss={() => setError(false)} />}<button>Повторить</button></>;
}
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  // В jsdom раскладки нет: без этого все элементы считались бы скрытыми.
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => root.render(<Page />));
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

const dismiss = (detail: number) => act(() => {
  const close = host.querySelector<HTMLElement>('[aria-label="Закрыть"]')!;
  close.focus();
  close.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
});

it('сообщение закрыли с клавиатуры: фокус там, куда ушёл бы Tab (B-70)', () => {
  dismiss(0);
  expect(document.activeElement?.textContent).toBe('Повторить');
});

it('закрыли мышью или касанием: фокус не переводим, поле открыло бы клавиатуру', () => {
  dismiss(1);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(document.activeElement).toBe(document.body);
});
