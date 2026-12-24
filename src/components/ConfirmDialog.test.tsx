// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ConfirmDialog } from './ConfirmDialog';

// ConfirmDialog собран на общем Dialog: проверяем то, что раньше каждая модалка
// делала сама, — роль, слой, стартовый фокус, Esc, клик по подложке и возврат фокуса.

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function render(props: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const onConfirm = props.onConfirm ?? vi.fn();
  const onCancel = props.onCancel ?? vi.fn();
  act(() => {
    root!.render(createElement(ConfirmDialog, {
      open: props.open ?? true,
      message: props.message ?? 'Удалить заметку?',
      confirmLabel: props.confirmLabel,
      onConfirm,
      onCancel,
    }));
  });
  return { onConfirm, onCancel };
}

function mount(): void {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
}

async function flushFrame() {
  await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null; host = null;
  document.body.innerHTML = '';
});

describe('ConfirmDialog', () => {
  it('рендерит alertdialog поверх модалок с сообщением в aria-describedby', () => {
    mount();
    render({ message: 'Удалить главу «Снег и колокол»?' });
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.classList.contains('dialog')).toBe(true);
    expect(dialog.closest('.dialog-scrim')?.classList.contains('dialog-scrim--top')).toBe(true);
    const descId = dialog.getAttribute('aria-describedby')!;
    expect(document.getElementById(descId)?.textContent).toBe('Удалить главу «Снег и колокол»?');
  });

  it('ставит фокус на безопасное действие «Отмена»', async () => {
    mount();
    render();
    await flushFrame();
    expect(document.activeElement?.textContent).toBe('Отмена');
  });

  it('Esc и клик по подложке вызывают onCancel, клик по панели — нет', () => {
    mount();
    const { onCancel } = render();
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    act(() => { dialog.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onCancel).not.toHaveBeenCalled();
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    act(() => { (dialog.parentElement as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('подтверждение вызывает onConfirm один раз и блокирует повторный клик', async () => {
    mount();
    let resolve: () => void = () => {};
    const onConfirm = vi.fn(() => new Promise<void>((r) => { resolve = r; }));
    render({ onConfirm, confirmLabel: 'Удалить' });
    const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!;
    await act(async () => { confirm.click(); });
    await act(async () => { confirm.click(); });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(confirm.textContent).toBe('Удалить…');
    expect(confirm.disabled).toBe(true);
    await act(async () => { resolve(); });
  });

  it('сорвавшееся действие: окно остаётся, называет причину и даёт повторить', async () => {
    mount();
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(undefined);
    render({ onConfirm, confirmLabel: 'Удалить' });
    const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!;
    const alert = () => document.querySelector('[role="alertdialog"] [role="alert"]');
    await act(async () => { confirm.click(); });
    expect(alert()?.textContent).toBe('Нет соединения с сервером. Проверьте интернет и повторите.');
    expect(confirm.disabled).toBe(false);
    await act(async () => { confirm.click(); });
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(alert()).toBeNull();
  });

  it('пока действие идёт, Esc и подложка не закрывают окно, а после сбоя фокус на повторе', async () => {
    mount();
    let fail: (e: Error) => void = () => {};
    const { onCancel } = render({ onConfirm: () => new Promise<void>((_, reject) => { fail = reject; }) });
    await flushFrame();
    const dialog = document.querySelector('[role="alertdialog"]') as HTMLElement;
    const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!;
    const escape = () => act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await act(async () => { confirm.focus(); confirm.click(); });
    expect(document.activeElement).toBe(dialog);
    escape();
    act(() => { (dialog.parentElement as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onCancel).not.toHaveBeenCalled();

    await act(async () => { fail(new Error('Failed to fetch')); });
    expect(document.activeElement).toBe(confirm);
    escape();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('окно, которое закрывают сразу по кнопке, возвращает фокус, а не держит его при себе', async () => {
    mount();
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    render({ onConfirm: () => render({ open: false }) as never });
    await flushFrame();
    const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!;
    await act(async () => { confirm.focus(); confirm.click(); });
    await flushFrame();
    expect(document.activeElement).toBe(opener);
  });

  it('действие завершилось, а окно не закрыли: Esc работает', async () => {
    mount();
    const { onCancel } = render({ onConfirm: async () => {} });
    const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Удалить')!;
    await act(async () => { confirm.click(); });
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('возвращает фокус на кнопку, которая открыла диалог', async () => {
    mount();
    const opener = document.createElement('button');
    opener.textContent = 'Удалить заметку';
    document.body.appendChild(opener);
    opener.focus();
    render({ open: true });
    await flushFrame();
    expect(document.activeElement).not.toBe(opener);
    render({ open: false });
    await flushFrame();
    expect(document.activeElement).toBe(opener);
  });
});
