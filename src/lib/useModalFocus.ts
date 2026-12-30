import { useCallback, useEffect, useRef, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';

// Фокус модалок/дроверов: единая реализация вместо копий в каждом компоненте.
// - при открытии фокус переходит в модалку (на initialRef или на саму панель);
// - Tab/Shift+Tab не выходят за пределы панели (trapTab в onKeyDown панели);
// - после закрытия фокус возвращается туда, откуда модалку открыли.

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(', ');

export function trapTab(e: KeyboardEvent<HTMLElement>, container: HTMLElement | null = e.currentTarget) {
  if (e.key !== 'Tab' || !container) return;
  const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (focusable.length === 0) { e.preventDefault(); return; }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === container)) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault(); first.focus();
  }
}

/**
 * Возврат фокуса закрывшейся выезжающей панели. Если его уже забрал тот, кто открылся поверх
 * (поиск по книге), не отбираем.
 */
export function returnFocus(to: HTMLElement | null, panel: HTMLElement | null) {
  const active = document.activeElement;
  if (active && active !== document.body && !panel?.contains(active)) return;
  to?.focus();
}

/**
 * Фокус никем не занят: пропал вместе с кнопкой, остался на отключённой или осел на блоке вокруг `near`. Последнее —
 * Safari: нажатая мышью кнопка фокус там не получает, он уходит ближайшему блоку с `tabIndex` (вкладке, окну).
 */
export function isFocusLost(near: Element | null | undefined): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active.matches(':disabled') || (!!near && active !== near && active.contains(near));
}

/** Закрывшееся окно подтверждения ещё видно в анимации и держит фокус. */
const inConfirm = () => !!document.activeElement?.closest('[role="alertdialog"]');

/**
 * Действие убрало или отключило нажатую кнопку. Когда меняется `key`, потерянный фокус встаёт на `target()`.
 * Автор уже в другом месте — не отбираем.
 */
export function useFocusIfLost(key: unknown, target: () => HTMLElement | null | undefined) {
  const seen = useRef(key);
  const targetRef = useRef(target);
  useEffect(() => { targetRef.current = target; });
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    const el = targetRef.current();
    if (el && (isFocusLost(el) || inConfirm())) returnToText(el); // зажатый Enter не должен нажать и новую кнопку
  }, [key]);
}

/** Кнопка, которая исчезнет от нажатия («×» у сообщения), отдаёт фокус тому, куда ушёл бы Tab. */
export function focusNext(button: HTMLElement) {
  const scope = button.closest('[aria-modal="true"]') ?? document;
  const all = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  const at = all.indexOf(button);
  const next = all[at + 1] ?? all[at - 1];
  if (next) returnToText(next);
}

/** Где автор пишет: текст главы или свободной сцены и её название. */
const MANUSCRIPT = '[contenteditable="true"], .sheet-title';

/** Поле рукописи, в котором автор печатал перед открытием формы. В шторке — null: она вернёт фокус сама, когда закроется. */
export function typingCursor(panel: HTMLElement | null): HTMLElement | null {
  const active = document.activeElement;
  if (panel?.closest('[aria-modal="true"]') || !(active instanceof HTMLElement)) return null;
  return active.closest(MANUSCRIPT) ? active : null;
}

/** `onMouseDown` блока кнопок рядом с рукописью: нажатая мышью посреди набора кнопка курсор не забирает. Автор не печатал — фокус на ней, как обычно. */
export function keepTypingFocus(e: MouseEvent) {
  if (!(e.target as Element).closest('button, [role="button"]')) return; // остальной текст можно выделить
  if (document.activeElement?.closest(MANUSCRIPT)) e.preventDefault();
}

/** Возвращает курсор в рукопись (или фокус на кнопку). Клавиша, закрывшая форму, может быть ещё зажата: её повторы туда не попадают. */
export function returnToText(text: Pick<HTMLElement, 'focus'>) {
  const release = () => {
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('keyup', release, true);
  };
  const onKeyDown = (e: globalThis.KeyboardEvent) => {
    if (!e.repeat) { release(); return; }
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keyup', release, true);
  text.focus();
}

/**
 * Форма, которая раскрывается прямо на странице и прячет кнопку, что её открыла: без этого фокус
 * пропадал вместе с кнопкой, и с клавиатуры приходилось искать место заново. Открылась — фокус в первом поле, закрылась — на `back()`,
 * не сохранилась (`failed`) — на кнопке отправки. Форма, вернувшаяся вместе со страницей или с прежним `owner`
 * (герой, связь), фокус не забирает: её открыл не автор.
 */
export function useInlineFormFocus(
  owner: string,
  open: boolean,
  failed: boolean,
  formRef: RefObject<HTMLFormElement | null>,
  back: () => HTMLElement | null | undefined,
) {
  const wasOpen = useRef(open);
  const ownerRef = useRef(owner);
  const backRef = useRef(back);
  useEffect(() => { backRef.current = back; });
  useEffect(() => {
    const returned = ownerRef.current !== owner;
    ownerRef.current = owner;
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (open && returned) return;
    if (open) formRef.current?.querySelector<HTMLElement>('select, input')?.focus();
    else {
      const target = backRef.current();
      if (target && isFocusLost(target)) returnToText(target);
    }
  }, [owner, open, formRef]);
  useEffect(() => {
    if (open && failed && isFocusLost(formRef.current)) {
      formRef.current?.querySelector<HTMLElement>('[type="submit"]')?.focus();
    }
  }, [open, failed, formRef]);
}

/**
 * Запись удалили, и вернуть фокус некуда: кнопка исчезла вместе с ней, а следующий Tab начинал
 * с верха страницы. Фокус встаёт на соседнюю запись (`data-focus-id`), в пустом списке — на `fallbackRef`.
 * Возвращённую функцию вызвать перед удалением с тем списком, который видит автор; ответ — id соседа.
 */
export function useFocusAfterDelete(
  items: readonly { id: string }[] | undefined,
  fallbackRef: RefObject<HTMLElement | null>,
) {
  const deletedRef = useRef<{ id: string; neighbourId?: string } | null>(null);
  useEffect(() => {
    const deleted = deletedRef.current;
    if (!deleted || !items || items.some((x) => x.id === deleted.id)) return;
    deletedRef.current = null;
    // Сравнением, а не селектором: id слова из словаря — само слово, в нём бывает кавычка.
    const neighbour = [...document.querySelectorAll<HTMLElement>('[data-focus-id]')]
      .find((el) => el.dataset.focusId === deleted.neighbourId);
    const target = neighbour || fallbackRef.current;
    if (!isFocusLost(target) && !inConfirm()) return; // ушёл сам — не отбираем
    if (target) returnToText(target); // зажатый Enter не должен открыть удаление соседней
  }, [items, fallbackRef]);
  return useCallback((id: string, visible: readonly { id: string }[]) => {
    const at = visible.findIndex((x) => x.id === id);
    const neighbourId = (visible[at + 1] ?? visible[at - 1])?.id;
    deletedRef.current = { id, neighbourId };
    return neighbourId;
  }, []);
}

/**
 * Кнопка или поле, отключённые на время запроса, теряют фокус: следующий Tab уходил за окно. Пока ответа нет, фокус
 * держит само окно, потом возвращает на прежнее место — если автор не перешёл на другое сам. Кнопка исчезла совсем —
 * фокус тоже остаётся у окна: иначе следующий Tab ушёл бы на страницу под ним.
 * Годится и блоку страницы: держать фокус ему нечем (нет tabIndex), но на место он вернётся.
 */
export function useHoldFocusWhileDisabled(open: boolean, panelRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    let last: Element | null = null;
    let held: HTMLElement | null = null;
    let panel: HTMLElement | null = null;
    const remember = (e: FocusEvent) => {
      if (e.target === panel) return;
      last = e.target as Element;
      // Автор уже на другом месте. Прежняя кнопка могла исчезнуть или остаться отключённой: ждать её — не удержать следующую.
      if (last !== held) held = null;
    };
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (held && !held.matches(':disabled')) {
        if (held.isConnected && (active === panel || active === document.body)) returnToText(held);
        held = null;
      } else if (!held && last instanceof HTMLElement && last.isConnected && last.matches(':disabled') && (active === last || active === panel || active === document.body)) {
        held = last;
        panel?.focus({ preventScroll: true });
      } else if (last && !last.isConnected) {
        last = held = null;
        if (active === document.body) panel?.focus({ preventScroll: true });
      }
    });
    // Панель может смонтироваться кадром позже (анимация появления).
    const raf = requestAnimationFrame(() => {
      panel = panelRef.current;
      if (!panel) return;
      if (panel.contains(document.activeElement) && document.activeElement !== panel) last = document.activeElement;
      panel.addEventListener('focusin', remember);
      observer.observe(panel, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
    });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      panel?.removeEventListener('focusin', remember);
    };
  }, [open, panelRef]);
}

export function useModalFocus(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
  initialRef?: RefObject<HTMLElement | null>,
) {
  const returnToRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement;
    returnToRef.current = prev instanceof HTMLElement && prev !== document.body ? prev : null;
    const opener = prev?.closest<HTMLElement>('[aria-modal="true"]');
    const own = panelRef.current;
    // Панель может смонтироваться кадром позже (анимация появления).
    const raf = requestAnimationFrame(() => {
      const panel = panelRef.current;
      // Если фокус уже внутри панели (пользователь или шаг диалога перевели его), не отбираем.
      if (panel?.contains(document.activeElement)) return;
      (initialRef?.current ?? panel)?.focus();
    });
    return () => {
      cancelAnimationFrame(raf);
      const back = returnToRef.current;
      const active = document.activeElement;
      if (!back?.isConnected) {
        // Действие убрало и саму кнопку: фокус остаётся в окне, из которого открывали это.
        if (opener?.isConnected && (!active || active === document.body || own?.contains(active))) opener.focus();
        return;
      }
      // Safari: открыли кнопкой, а запомнился блок вокруг неё. Внутри него фокус уже поставили на соседнюю запись.
      if (active && active !== back && back.contains(active) && active.closest('[aria-modal="true"]') === opener) return;
      if (back.closest(MANUSCRIPT)) returnToText(back);
      else back.focus();
    };
  }, [open, panelRef, initialRef]);
}
