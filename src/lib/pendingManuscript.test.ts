import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPendingManuscript, loadPendingManuscript, savePendingManuscript } from './pendingManuscript';

const text = 'Глава 1\n\nКорна исчезла за одну ночь.';
const file = () => new File([text], 'Северный архив.txt', { type: 'text/plain' });

beforeEach(async () => { await clearPendingManuscript(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('рукопись ждёт входа в этом браузере', () => {
  it('возвращается тем же файлом и остаётся до явного удаления', async () => {
    expect(await savePendingManuscript(file())).toBe(true);
    const got = await loadPendingManuscript();
    expect(got?.name).toBe('Северный архив.txt');
    expect(new TextDecoder().decode(await got!.arrayBuffer())).toBe(text);
    expect(await loadPendingManuscript()).not.toBeNull();
    await clearPendingManuscript();
    expect(await loadPendingManuscript()).toBeNull();
  });

  it('новый файл заменяет прежний', async () => {
    await savePendingManuscript(file());
    await savePendingManuscript(new File(['x'], 'Другая.txt'));
    expect((await loadPendingManuscript())?.name).toBe('Другая.txt');
  });

  it('через сутки файл не отдаётся и стирается', async () => {
    await savePendingManuscript(file());
    const day = Date.now() + 24 * 60 * 60 * 1000 + 1;
    vi.spyOn(Date, 'now').mockReturnValue(day);
    expect(await loadPendingManuscript()).toBeNull();
    vi.mocked(Date.now).mockRestore();
    expect(await loadPendingManuscript()).toBeNull();
  });

  it('без хранилища сообщает, что файл не сохранён', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await savePendingManuscript(file())).toBe(false);
    expect(await loadPendingManuscript()).toBeNull();
    await expect(clearPendingManuscript()).resolves.toBeUndefined();
  });
});
