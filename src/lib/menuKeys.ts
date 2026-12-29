// Клавиатура выпадающих меню (role="menu"): стрелки, Home/End, Escape и Tab (B-55).
import type { KeyboardEvent } from 'react';

const items = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];

/** `ref` меню: при открытии фокус встаёт на отмеченный пункт, иначе на первый. */
export function focusMenu(menu: HTMLElement | null): void {
  if (!menu) return;
  (menu.querySelector<HTMLElement>('[aria-checked="true"]') ?? items(menu)[0])?.focus();
}

/** То же, но всегда с первого пункта: отмеченный тип главы стоит в середине меню действий. */
export function focusFirstItem(menu: HTMLElement | null): void {
  if (menu && !menu.contains(document.activeElement)) items(menu)[0]?.focus();
}

/** `onKeyDown` меню. `trigger` — кнопка, открывшая его: на неё возвращается фокус. */
export function onMenuKeyDown(e: KeyboardEvent<HTMLElement>, close: () => void, trigger: HTMLElement | null): void {
  if (e.key === 'Escape' || e.key === 'Tab') {
    // Escape гасим, чтобы он не закрыл заодно то, что под меню; Tab идёт дальше уже от кнопки.
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
    trigger?.focus();
    close();
    return;
  }
  const list = items(e.currentTarget);
  const at = list.indexOf(document.activeElement as HTMLElement);
  const next = e.key === 'ArrowDown' ? at + 1
    : e.key === 'ArrowUp' ? (at < 0 ? -1 : at - 1)
    : e.key === 'Home' ? 0
    : e.key === 'End' ? -1
    : null;
  if (next === null) return;
  e.preventDefault();
  list.at(next % list.length)?.focus();
}
