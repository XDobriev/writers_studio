// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

// L-18: правка со второго устройства не должна пропадать молча.
// Мини-база в памяти: условия eq, updated_at сдвигается при каждом обновлении.
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: new Map<string, Map<string, Record<string, unknown>>>(),
  clock: 0,
  failInsert: false,
  /** Права дают читать, но не писать: update отвечает «0 строк», строка не меняется. */
  refuseUpdate: false,
  beforeUpdate: null as null | (() => void),
}));

vi.mock('./supabase', () => {
  const table = (name: string) => {
    if (!db.tables.has(name)) db.tables.set(name, new Map());
    return db.tables.get(name)!;
  };
  const from = (name: string) => {
    const filters: [string, unknown][] = [];
    let op: 'select' | 'update' | 'insert' = 'select';
    let payload: Record<string, unknown> = {};
    const run = (single: boolean) => {
      const rows = table(name);
      if (op === 'insert') {
        if (db.failInsert) return { data: null, error: { message: 'сбой копии', code: '42501' } };
        if (rows.has(payload.id as string)) return { data: null, error: { message: 'duplicate', code: '23505' } };
        rows.set(payload.id as string, { ...payload });
        return { data: { ...payload }, error: null };
      }
      if (op === 'update') {
        const hook = db.beforeUpdate;
        db.beforeUpdate = null;
        hook?.();
      }
      const found = op === 'update' && db.refuseUpdate
        ? undefined
        : [...rows.values()].find((r) => filters.every(([c, v]) => r[c] === v));
      if (found && op === 'update') {
        Object.assign(found, payload);
        if ('updated_at' in found) found.updated_at = `t${++db.clock}`;
      }
      if (!found && single) return { data: null, error: { message: 'no rows', code: 'PGRST116' } };
      return { data: found ? { ...found } : null, error: null };
    };
    const api = {
      select: () => api,
      eq: (c: string, v: unknown) => { filters.push([c, v]); return api; },
      update: (p: Record<string, unknown>) => { op = 'update'; payload = p; return api; },
      insert: (p: Record<string, unknown>) => { op = 'insert'; payload = p; return api; },
      single: async () => run(true),
      maybeSingle: async () => run(false),
      then: (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) =>
        Promise.resolve(run(false)).then(ok, fail),
    };
    return api;
  };
  return {
    supabase: {
      from,
      auth: { getSession: async () => ({ data: { session: { access_token: 't', user: { id: 'u-here' } } } }) },
    },
    storagePathFromPublicUrl: () => null,
  };
});

import { updateCharacter } from './characters';
import { updateTimelineEvent } from './timeline';
import { updateLocation } from './locations';
import { updateNote } from './notes';
import { updateArticle } from './encyclopedia';
import { FOREIGN_TEXT_EVENT } from './foreignText';
import { clearOfflineStore, listOfflineConflicts } from './offlineStore';

const put = (name: string, row: Row) => {
  if (!db.tables.has(name)) db.tables.set(name, new Map());
  db.tables.get(name)!.set(row.id as string, { ...row });
};
const get = (name: string, id: string) => db.tables.get(name)?.get(id);
const copies = () => [...(db.tables.get('notes')?.values() ?? [])].filter((n) => n.custom_label === 'Копия');

const anna = (patch: Row = {}) => ({
  id: 'ch1', book_id: 'b1', name: 'Анна', appearance: 'Русая.', backstory: '', updated_at: 't0', ...patch,
});

beforeEach(async () => {
  db.tables.clear();
  db.clock = 0;
  db.failInsert = false;
  db.refuseUpdate = false;
  db.beforeUpdate = null;
  await clearOfflineStore();
});

describe('чужой текст не затирается молча', () => {
  it('персонажа дописали на другом устройстве: свой текст записан, чужой лежит заметкой', async () => {
    put('characters', anna({ appearance: 'Русая, шрам на брови.' }));

    await updateCharacter('ch1', { appearance: 'Русая. Высокая.' }, { appearance: 'Русая.' });

    expect(get('characters', 'ch1')?.appearance).toBe('Русая. Высокая.');
    const [copy] = copies();
    expect(copy.text).toContain('Русая, шрам на брови.');
    expect(copy.text).toContain('Персонаж «Анна»');
    expect(copy.text).toContain('Внешность');
    expect(copy).toMatchObject({ book_id: 'b1', user_id: 'u-here', kind: 'custom' });
  });

  it('о копии сообщают сразу и записывают в журнал книги', async () => {
    put('characters', anna({ appearance: 'Рыжая.' }));
    const seen = vi.fn();
    window.addEventListener(FOREIGN_TEXT_EVENT, seen);

    await updateCharacter('ch1', { appearance: 'Седая.' }, { appearance: 'Русая.' });

    window.removeEventListener(FOREIGN_TEXT_EVENT, seen);
    expect(seen).toHaveBeenCalledTimes(1);
    expect((seen.mock.calls[0][0] as CustomEvent).detail).toEqual({ bookId: 'b1' });
    expect(await listOfflineConflicts('b1')).toMatchObject([{ kind: 'note', chapterId: 'ch1', chapterTitle: 'Персонаж «Анна»' }]);
  });

  it('сообщают после записи своего текста: перечитывание по событию не вернёт чужой', async () => {
    put('notes', { id: 'n1', book_id: 'b1', chapter_id: null, kind: 'idea', text: 'С телефона.', updated_at: 't0' });
    let atEvent: unknown;
    const listen = () => { atEvent = get('notes', 'n1')?.text; };
    window.addEventListener(FOREIGN_TEXT_EVENT, listen);

    await updateNote('n1', 'idea', 'С ноутбука.', undefined, undefined, { text: 'Было.' });

    window.removeEventListener(FOREIGN_TEXT_EVENT, listen);
    expect(atEvent).toBe('С ноутбука.');
  });

  it('на сервере то, что форма и показывала: копии нет', async () => {
    put('characters', anna({ updated_at: 't9' }));

    await updateCharacter('ch1', { appearance: 'Седая.' }, { appearance: 'Русая.' });

    expect(get('characters', 'ch1')?.appearance).toBe('Седая.');
    expect(copies()).toHaveLength(0);
  });

  it('свой текст содержит чужой целиком: копировать нечего', async () => {
    put('characters', anna({ appearance: 'Русая. Высокая.' }));

    await updateCharacter('ch1', { appearance: 'Русая. Высокая. Шрам.' }, { appearance: 'Русая.' });

    expect(copies()).toHaveLength(0);
  });

  it('копию сохранить не удалось: чужой текст остаётся на месте', async () => {
    put('characters', anna({ appearance: 'Рыжая.' }));
    db.failInsert = true;

    await expect(updateCharacter('ch1', { appearance: 'Седая.' }, { appearance: 'Русая.' })).rejects.toThrow('сбой копии');
    expect(get('characters', 'ch1')?.appearance).toBe('Рыжая.');
  });

  it('повтор той же отправки не плодит копии', async () => {
    put('characters', anna({ appearance: 'Рыжая.' }));
    await updateCharacter('ch1', { appearance: 'Седая.' }, { appearance: 'Русая.' });
    put('characters', anna({ appearance: 'Рыжая.' }));

    await updateCharacter('ch1', { appearance: 'Седая.' }, { appearance: 'Русая.' });

    expect(copies()).toHaveLength(1);
  });

  it('чужая запись успела между чтением и записью: она тоже сохраняется копией', async () => {
    put('characters', anna());
    db.beforeUpdate = () => Object.assign(get('characters', 'ch1')!, { appearance: 'Рыжая.', updated_at: 't-other' });

    await updateCharacter('ch1', { appearance: 'Седая.' }, { appearance: 'Русая.' });

    expect(get('characters', 'ch1')?.appearance).toBe('Седая.');
    expect(copies().map((n) => n.text)).toEqual([expect.stringContaining('Рыжая.')]);
  });

  it('без точки отсчёта (очередь прошлой версии) чужой текст всё равно сохраняется', async () => {
    put('characters', anna({ appearance: 'Рыжая.' }));

    await updateCharacter('ch1', { appearance: 'Седая.' });

    expect(copies()).toHaveLength(1);
  });

  it('короткие поля пишутся как раньше, без копий', async () => {
    put('characters', anna({ name: 'Аня' }));

    await updateCharacter('ch1', { name: 'Анна Петровна' });

    expect(get('characters', 'ch1')?.name).toBe('Анна Петровна');
    expect(copies()).toHaveLength(0);
  });

  it('строки больше нет: та же ошибка PGRST116, что и раньше', async () => {
    await expect(updateCharacter('нет', { appearance: 'x' }, { appearance: '' }))
      .rejects.toMatchObject({ code: 'PGRST116' });
  });

  // Иначе правка из очереди без права на запись висела бы в ней вечно.
  it('сервер не принял запись, а строка не менялась: тот же PGRST116', async () => {
    put('characters', anna());
    db.refuseUpdate = true;

    await expect(updateCharacter('ch1', { appearance: 'Седая.' }, { appearance: 'Русая.' }))
      .rejects.toMatchObject({ code: 'PGRST116' });
  });

  it('то же для заметки без колонки updated_at', async () => {
    put('notes', { id: 'n1', book_id: 'b1', chapter_id: null, kind: 'idea', text: 'Было.' });
    db.refuseUpdate = true;

    await expect(updateNote('n1', 'idea', 'Стало.', undefined, undefined, { text: 'Было.' }))
      .rejects.toMatchObject({ code: 'PGRST116' });
  });

  it('событие хронологии', async () => {
    put('timeline_events', { id: 'e1', book_id: 'b1', title: 'Пожар', description: 'С телефона.', updated_at: 't0' });

    await updateTimelineEvent('e1', { description: 'С ноутбука.' }, { description: '' });

    expect(copies()[0].text).toContain('Событие «Пожар»');
    expect(copies()[0].text).toContain('С телефона.');
  });

  it('локация', async () => {
    put('locations', { id: 'l1', book_id: 'b1', name: 'Порт', description: 'С телефона.', updated_at: 't0' });

    await updateLocation('l1', { description: 'С ноутбука.' }, { description: '' });

    expect(copies()[0].text).toContain('Локация «Порт»');
  });

  it('статья энциклопедии', async () => {
    put('encyclopedia_articles', { id: 'a1', book_id: 'b1', title: 'Синяя папка', body: 'С телефона.', updated_at: 't0' });
    await updateArticle('a1', { body: 'С ноутбука.' }, { body: 'Было.' });
    expect(get('encyclopedia_articles', 'a1')?.body).toBe('С ноутбука.');
    expect(copies()[0].text).toContain('Статья «Синяя папка» · Описание');
    expect(copies()[0].text).toContain('С телефона.');
  });

  it('заметка: копия остаётся при той же главе', async () => {
    put('notes', { id: 'n1', book_id: 'b1', chapter_id: 'c5', kind: 'idea', text: 'С телефона.', updated_at: 't0' });

    await updateNote('n1', 'idea', 'С ноутбука.', undefined, undefined, { text: 'Было.' });

    expect(get('notes', 'n1')?.text).toBe('С ноутбука.');
    expect(copies()).toMatchObject([{ chapter_id: 'c5', text: expect.stringContaining('С телефона.') }]);
  });

  it('заметки без колонки updated_at (миграция ещё не применена) сохраняются', async () => {
    put('notes', { id: 'n1', book_id: 'b1', chapter_id: null, kind: 'idea', text: 'Было.' });

    await updateNote('n1', 'idea', 'Стало.', undefined, undefined, { text: 'Было.' });

    expect(get('notes', 'n1')?.text).toBe('Стало.');
    expect(copies()).toHaveLength(0);
  });
});
