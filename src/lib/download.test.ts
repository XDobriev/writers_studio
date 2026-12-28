// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { triggerDownload } from './download';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

// Safari на iPhone сначала спрашивает «Загрузить?» и читает файл после ответа: отозванный адрес срывает скачивание.
it('адрес файла живёт минуту после нажатия, потом память освобождается', () => {
  vi.useFakeTimers();
  URL.createObjectURL = () => 'blob:book';
  const revoke = URL.revokeObjectURL = vi.fn();
  const names: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
  triggerDownload(new Blob(['x']), 'роман.epub');
  expect(names).toEqual(['роман.epub']);
  vi.advanceTimersByTime(59_000);
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1_000);
  expect(revoke).toHaveBeenCalledWith('blob:book');
});
