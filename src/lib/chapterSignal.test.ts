// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { announceChapterSaved, watchChapter } from './chapterSignal';

const opened: (() => void)[] = [];
afterEach(() => { opened.splice(0).forEach((stop) => stop()); });

const watch = (id: string) => {
  const changed = vi.fn();
  opened.push(watchChapter(id, changed));
  return changed;
};

/** Сообщение, какое пришло бы из другой вкладки. */
const fromOtherTab = (chapterId: string) => {
  const channel = new BroadcastChannel('avtorstudio-chapter-saved');
  channel.postMessage({ chapterId, from: 'other-tab' });
  channel.close();
};
const delivered = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('watchChapter', () => {
  it('срабатывает на запись этой главы в другой вкладке, не на чужую главу и не на свою запись', async () => {
    const changed = watch('c1');
    announceChapterSaved('c1');
    fromOtherTab('c2');
    await delivered();
    expect(changed).not.toHaveBeenCalled();

    fromOtherTab('c1');
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  });

  it('срабатывает при возвращении на страницу: другое устройство само не сообщит', () => {
    const changed = watch('c1');
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('после отписки молчит', async () => {
    const changed = vi.fn();
    watchChapter('c1', changed)();
    fromOtherTab('c1');
    window.dispatchEvent(new Event('focus'));
    await delivered();
    expect(changed).not.toHaveBeenCalled();
  });
});

it('модуль грузится и без crypto.randomUUID (http, старый Safari): иначе падает всё приложение', async () => {
  vi.resetModules();
  vi.stubGlobal('crypto', {});
  try {
    await expect(import('./chapterSignal')).resolves.toBeDefined();
  } finally {
    vi.unstubAllGlobals();
  }
});
