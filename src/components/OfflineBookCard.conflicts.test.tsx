// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../lib/supabase', () => ({ supabase: {} }));

import { OfflineBookCard } from './OfflineBookCard';
import { clearOfflineStore, recordOfflineConflict } from '../lib/offlineStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  await clearOfflineStore();
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); });

const record = { bookId: 'b1', createdAt: 1, chapterTitle: 'У костра' };

async function render() {
  await act(async () => {
    root.render(<MemoryRouter><OfflineBookCard bookId="b1" chapters={[]} /></MemoryRouter>);
  });
  await vi.waitFor(() => expect(container.textContent).toContain('У костра'));
}

const hrefs = () => [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));

describe('OfflineBookCard: конфликт свободной сцены', () => {
  it('ведёт в сцену и называет, где лежит копия', async () => {
    await recordOfflineConflict({
      ...record, kind: 'draft', chapterId: 's1', versionLabel: 'У костра (копия из другого окна, 14:32)',
    });

    await render();

    expect(hrefs()).toContain('/books/b1/editor?draft=s1');
    expect(container.textContent).toContain('копия сохранена в «Черновиках»');
    expect(container.textContent).toContain('При сохранении в сцену записан ваш текст');
    expect(container.textContent).not.toContain('«Версиях»');
  });

  it.each([
    ['here', 'Вы убрали сцену, а в ней был ещё текст'],
    ['elsewhere', 'Сцену удалили или перенесли · ваш текст'],
    ['chapter', 'Вы удалили главу, а в ней был ещё текст'],
  ] as const)('удалённая сцена (%s) объяснена и ведёт в копию', async (deleted, text) => {
    await recordOfflineConflict({ ...record, kind: 'draft', deleted, chapterId: 'copy-1', versionLabel: 'У костра (копия)' });

    await render();

    expect(container.textContent).toContain(text);
    expect(hrefs()).toContain('/books/b1/editor?draft=copy-1');
  });

  it('конфликт главы по-прежнему ведёт в главу и в «Версии»', async () => {
    await recordOfflineConflict({ ...record, chapterId: 'c1', versionLabel: 'Из другого окна · 14:32' });

    await render();

    expect(hrefs()).toContain('/books/b1/editor?chapter=c1');
    expect(container.textContent).toContain('«Версиях»');
    // Запись — о прошлом сохранении: соавтор или другое устройство могли с тех пор записать своё.
    expect(container.textContent).toContain('При сохранении в главу записан ваш текст · копия: Из другого окна · 14:32');
  });

  it('персонаж, событие, локация или заметка ведут в «Заметки», где лежит копия', async () => {
    await recordOfflineConflict({ ...record, kind: 'note', chapterId: 'ch1', versionLabel: 'заметка «Копия», 14:32' });

    await render();

    expect(hrefs()).toContain('/books/b1/notes');
    expect(container.textContent).toContain('копия сохранена в «Заметках»');
    expect(container.textContent).toContain('Записан ваш текст · другой вариант: заметка «Копия», 14:32');
    expect(container.textContent).not.toContain('«Версиях»');
    expect(container.textContent).not.toContain('Открыть главу');
  });
});
