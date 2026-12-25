import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_SHEET } from './characterSheet';
import { clearPendingHero, dropExpiredHero, loadPendingHero, savePendingHero, type HeroDraft } from './pendingHero';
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

  it('просроченный стирается при любом открытии сайта, свежий остаётся', async () => {
    const now = Date.now();
    await savePendingHero(draft);
    await dropExpiredHero();
    expect(await loadPendingHero()).not.toBeNull();
    vi.spyOn(Date, 'now').mockReturnValue(now + 7 * DAY + 60_000);
    await dropExpiredHero();
    vi.mocked(Date.now).mockReturnValue(now);
    expect(await loadPendingHero()).toBeNull();
  });

  it('проверка срока не заводит базу тому, кто анкету не открывал', async () => {
    await new Promise((done) => { indexedDB.deleteDatabase('avtorstudio-pending-hero').onsuccess = done; });
    await dropExpiredHero();
    expect((await indexedDB.databases()).map((base) => base.name)).not.toContain('avtorstudio-pending-hero');
  });

  it('без хранилища сообщает об этом и не падает', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await savePendingHero(draft)).toBe(false);
    expect(await loadPendingHero()).toBeNull();
    await expect(dropExpiredHero()).resolves.toBeUndefined();
  });
});
