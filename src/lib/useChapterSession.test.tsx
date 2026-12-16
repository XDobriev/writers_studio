// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls: string[] = [];
const onContentTracked = vi.fn((html: string) => { calls.push(`track:${html}`); });
const onChapterSwitch = vi.fn((id: string) => { calls.push(`snapshot:${id}`); });
vi.mock('./useChapterVersioning', () => ({
  useChapterVersioning: () => ({ onContentTracked, onChapterSwitch }),
}));
vi.mock('./queries', () => ({ useChapterContent: () => ({ data: undefined }) }));
vi.mock('./useChapterAutosave', () => ({
  useRecoveredChapterContent: (id: string | null) => ({ content: `<p>${id}</p>`, ready: true }),
}));

import { useChapterSession } from './useChapterSession';
import type { ChapterAutosave } from './useChapterAutosave';

const scheduleContent = vi.fn();
const refreshShownChapter = vi.fn((_id: string, _show: (content: string) => boolean) => Promise.resolve());
const autosave = { scheduleContent, refreshShownChapter } as unknown as ChapterAutosave;

type Session = ReturnType<typeof useChapterSession>;
let root: Root;
let container: HTMLDivElement;
let current: Session;

function Probe({ id }: { id: string | null }) {
  current = useChapterSession(autosave, {
    chapterId: id, bookId: 'b1', updatedAt: null, userId: 'u1', isPro: true,
    onBeforeSwitch: () => { calls.push('flush'); },
  });
  return null;
}

function render(id: string | null) {
  act(() => { root.render(createElement(Probe, { id })); });
}

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
});

describe('useChapterSession', () => {
  it('при смене главы: flush, снимок прежней главы, затем отслеживание новой', () => {
    render('c1');
    calls.length = 0;
    render('c2');
    expect(calls).toEqual(['flush', 'snapshot:c1', 'track:<p>c2</p>']);
  });

  it('правка отслеживается для версий и уходит в автосохранение', () => {
    render('c1');
    current.onEdit('<p>новое</p>');
    expect(onContentTracked).toHaveBeenLastCalledWith('<p>новое</p>');
    expect(scheduleContent).toHaveBeenCalledWith('c1', '<p>новое</p>');
  });

  it('удаляемой главе снимок не делается', () => {
    render('c1');
    current.skipSwitchSnapshot('c1');
    render('c2');
    expect(onChapterSwitch).not.toHaveBeenCalled();
  });

  it('возвращение на страницу перечитывает открытую главу и отдаёт новый текст редактору', () => {
    render('c1');
    const listener = vi.fn(() => true);
    current.onExternalText(listener);
    window.dispatchEvent(new Event('focus'));

    expect(refreshShownChapter).toHaveBeenCalledExactlyOnceWith('c1', expect.any(Function));
    const show = refreshShownChapter.mock.calls[0][1];
    expect(show('<p>чужой</p>')).toBe(true);
    expect(listener).toHaveBeenCalledWith('c1', '<p>чужой</p>');
  });

  it('если удаление не удалось, откат возвращает снимок при следующем уходе', () => {
    render('c1');
    const restore = current.skipSwitchSnapshot('c1');
    restore();
    render('c2');
    expect(onChapterSwitch).toHaveBeenCalledWith('c1');
  });
});
