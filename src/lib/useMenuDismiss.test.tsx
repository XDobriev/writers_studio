// @vitest-environment jsdom
// Меню книги и аккаунта: после Escape фокус возвращается на кнопку, открывшую меню (B-55).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { expect, it, vi } from 'vitest';
import { act, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useMenuDismiss } from './useMenuDismiss';

function Menu({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useMenuDismiss(open, () => { setOpen(false); onClose(); }, ref);
  return (
    <div ref={ref}>
      <button type="button">открыть</button>
      {open && <div role="menu"><button type="button" role="menuitem">пункт</button></div>}
    </div>
  );
}

it('Escape закрывает меню и возвращает фокус на кнопку', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const onClose = vi.fn();
  act(() => root.render(<Menu onClose={onClose} />));
  host.querySelector<HTMLElement>('[role="menuitem"]')!.focus();
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(onClose).toHaveBeenCalled();
  expect(document.activeElement).toBe(host.querySelector('button'));
  act(() => root.unmount());
  host.remove();
});
