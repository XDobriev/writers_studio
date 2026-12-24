import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_SHEET } from './characterSheet';
import { clearPendingHero, loadPendingHero, savePendingHero, type HeroDraft } from './pendingHero';
import { loadPendingManuscript, savePendingManuscript } from './pendingManuscript';

const draft: HeroDraft = {
  sheet: { ...EMPTY_SHEET, name: 'Марта' }, full: true, heroId: 'h', bookId: 'b', saveRequested: false,
};
const DAY = 24 * 60 * 60 * 1000;

beforeEach(async () => { await clearPendingHero(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('черновик анкеты', () => {
  it('возвращается целиком и не мешает рукописи калькулятора', async () => {
    await savePendingManuscript(new File(['x'], 'Роман.txt'));
    expect(await savePendingHero(draft)).toBe(true);
    expect(await loadPendingHero()).toMatchObject(draft);
    await clearPendingHero();
    expect(await loadPendingHero()).toBeNull();
    expect((await loadPendingManuscript())?.name).toBe('Роман.txt');
  });

  it('хранится 7 дней с последней правки', async () => {
    const now = Date.now();
    await savePendingHero(draft);
    vi.spyOn(Date, 'now').mockReturnValue(now + 6 * DAY);
    expect(await loadPendingHero()).not.toBeNull();
    vi.mocked(Date.now).mockReturnValue(now + 7 * DAY + 60_000);
    expect(await loadPendingHero()).toBeNull();
  });

  it('без хранилища сообщает об этом и не падает', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await savePendingHero(draft)).toBe(false);
    expect(await loadPendingHero()).toBeNull();
  });
});
