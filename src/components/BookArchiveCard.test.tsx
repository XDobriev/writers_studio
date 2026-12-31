// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '../lib/supabase';

const m = vi.hoisted(() => ({ build: vi.fn(), save: vi.fn(), goal: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('../lib/bookArchiveExport', () => ({ buildBookArchive: m.build }));
vi.mock('../lib/export', () => ({ slugify: (s: string) => s, triggerDownload: m.save }));
vi.mock('../lib/analytics', () => ({ trackGoal: m.goal }));
import { BookArchiveCard } from './BookArchiveCard';

let root: Root;
async function download() {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(<BookArchiveCard book={{ id: 'b', title: 'Роман' } as Book} />));
  act(() => document.querySelector('button')!.click());
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); });
}
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.resetAllMocks(); });

describe('карточка полного архива', () => {
  it('до скачивания говорит, что на Free восстановится не всё, а сам архив полный (B-78)', () => {
    root = createRoot(document.body.appendChild(document.createElement('div')));
    act(() => root.render(<BookArchiveCard book={{ id: 'b', title: 'Роман' } as Book} />));
    expect(document.body.textContent).toContain('Сам архив всегда полный');
    expect(document.body.textContent).toContain('не больше 3 героев, 10 событий и 10 статей энциклопедии');
  });

  it('скачивает ZIP с названием книги и датой', async () => {
    const blob = new Blob(['x']);
    m.build.mockResolvedValue({ blob, missing: 0, rejected: 0 });
    await download();
    expect(m.build).toHaveBeenCalledWith('b');
    expect(m.save).toHaveBeenCalledExactlyOnceWith(blob, expect.stringMatching(/^Роман-архив-\d{4}-\d\d-\d\d\.zip$/));
    expect(document.querySelector('[role="status"]')!.textContent).toContain('Архив скачан.');
    expect(m.goal).toHaveBeenCalledWith('archive_download');
  });

  it('говорит, сколько картинок не скачалось и записей не вошло', async () => {
    m.build.mockResolvedValue({ blob: new Blob(), missing: 2, rejected: 3 });
    await download();
    expect(document.querySelector('[role="status"]')!.textContent).toContain('Не скачалось картинок: 2');
    expect(document.querySelector('[role="status"]')!.textContent).toContain('бесплатный тариф: 3');
  });

  it('сбой называет причину, файла и цели нет', async () => {
    m.build.mockRejectedValue(new Error('Для архива нужен интернет.'));
    await download();
    expect(document.body.textContent).toContain('Для архива нужен интернет.');
    expect(m.save).not.toHaveBeenCalled();
    expect(m.goal).not.toHaveBeenCalled();
    expect(document.querySelector('button')!.disabled).toBe(false);
  });
});
