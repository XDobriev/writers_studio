import type { BrowserContext } from '@playwright/test';

// Подменённый сервер: книга живёт в памяти теста, наружу не уходит ни один запрос. Для проверок поведения
// браузера (фокус, курсор), которым настоящая база не нужна: быстрее и не занимают общий аккаунт.
// Отвечает на то, что спрашивает редактор; неизвестная таблица — пустая.

type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

const USER_ID = '00000000-0000-4000-8000-000000000001';
export const BOOK_ID = '00000000-0000-4000-8000-00000000b001';
export const CHAPTER_ID = '00000000-0000-4000-8000-00000000c001';
const SECOND_CHAPTER_ID = '00000000-0000-4000-8000-00000000c002';

const NOW = '2026-12-01T10:00:00.000Z';
const user = {
  id: USER_ID, aud: 'authenticated', role: 'authenticated', email: 'author@example.test',
  app_metadata: { provider: 'email' }, user_metadata: { full_name: 'Автор' }, created_at: NOW,
};

export function sampleBook(): Tables {
  const chapter = (id: string, position: number, title: string, content: string) => ({
    id, book_id: BOOK_ID, user_id: USER_ID, position, title, content, words: 2, status: 'draft', synopsis: '',
    chapter_type: 'chapter', pov_character_id: null, created_at: NOW, updated_at: NOW,
  });
  return {
    profiles: [{ user_id: USER_ID, plan: 'lifetime', plan_expires_at: null, display_name: 'Автор', avatar_url: null, user_dictionary: [], onboarded_at: NOW, letters_answered_at: NOW, trial_used: true }],
    books: [{ id: BOOK_ID, user_id: USER_ID, title: 'Учебная книга', author: 'Автор', genre: null, genres: [], cover: null, goal: 1000, words: 4, created_at: NOW, updated_at: NOW, share_token: null, map_bg_url: null, map_template: null, series_id: null }],
    chapters: [chapter(CHAPTER_ID, 0, 'Глава 1', '<p>Первая строка.</p>'), chapter(SECOND_CHAPTER_ID, 1, 'Глава 2', '<p>Вторая глава.</p>')],
  };
}

/** Фильтры PostgREST, которыми пользуется приложение; незнакомый не отбирает ничего. */
function matches(row: Row, params: URLSearchParams): boolean {
  for (const [column, filter] of params) {
    if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(column)) continue;
    const value = String(row[column] ?? null);
    const [, op, arg] = filter.match(/^(eq|neq|is|in)\.(.*)$/s) ?? [];
    if ((op === 'eq' || op === 'is') && value !== arg) return false;
    if (op === 'neq' && value === arg) return false;
    if (op === 'in' && !arg.slice(1, -1).split(',').map((x) => x.replace(/^"|"$/g, '')).includes(value)) return false;
  }
  return true;
}

/** Только запрошенные колонки, как у сервера: список глав приходит без текста. Вложенные таблицы и `*` — строка целиком. */
function pick(row: Row, select: string | null): Row {
  if (!select || !/^[\w,\s]+$/.test(select)) return row;
  return Object.fromEntries(select.split(',').map((c) => c.trim()).filter((c) => c in row).map((c) => [c, row[c]]));
}

/** Вход выполнен, а все запросы за пределы dev-сервера отвечает `tables`. Вызывать до первой страницы. */
export async function useFakeSupabase(context: BrowserContext, baseURL: string, tables: Tables): Promise<void> {
  const supabaseHost = new URL(process.env.VITE_SUPABASE_URL ?? 'https://fake.supabase.co').hostname;
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
  const expiresAt = Math.floor(Date.now() / 1000) + 86_400;
  const session = {
    access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: USER_ID, role: 'authenticated', session_id: 's1', exp: expiresAt })}.x`,
    refresh_token: 'fake', token_type: 'bearer', expires_in: 86_400, expires_at: expiresAt, user,
  };
  await context.addInitScript(([key, value]) => {
    localStorage.setItem(key, value);
    localStorage.setItem('cookie_consent_v1', 'rejected');
  }, [`sb-${supabaseHost.split('.')[0]}-auth-token`, JSON.stringify(session)]);

  const own = new URL(baseURL).origin;
  let seq = 0;
  await context.route((url) => url.origin !== own && url.protocol.startsWith('http'), async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*',
      'access-control-expose-headers': '*',
    };
    const json = (body: unknown, status = 200, more = {}) =>
      route.fulfill({ status, headers: { ...headers, ...more }, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname.endsWith('/auth/v1/user')) return json(user);
    const table = url.pathname.match(/\/rest\/v1\/(\w+)$/)?.[1];
    if (!table) return json(null); // RPC, функции, хранилище, счётчики

    const rows = (tables[table] ??= []);
    const found = rows.filter((row) => matches(row, url.searchParams));
    let result = found;
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Row | Row[];
      result = [body].flat().map((row) => ({
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, created_at: NOW, updated_at: NOW, ...row,
      }));
      rows.push(...result);
    } else if (request.method() === 'PATCH') {
      for (const row of found) Object.assign(row, request.postDataJSON(), { updated_at: new Date(Date.parse(NOW) + ++seq * 1000).toISOString() });
    } else if (request.method() === 'DELETE') {
      tables[table] = rows.filter((row) => !found.includes(row));
    }
    // Без страниц длинный список (больше ста героев) дочитывался бы бесконечно.
    if (request.method() === 'GET') {
      const from = Number(url.searchParams.get('offset') ?? 0);
      result = result.slice(from, from + Number(url.searchParams.get('limit') ?? 1000));
    }
    result = result.map((row) => pick(row, url.searchParams.get('select')));
    const range = { 'content-range': `${result.length ? `0-${result.length - 1}` : '*'}/${result.length}` };
    if (!(request.headers().accept ?? '').includes('vnd.pgrst.object')) return json(result, 200, range);
    if (result.length === 1) return json(result[0], 200, range);
    return json({ code: 'PGRST116', message: 'no rows', details: `The result contains ${result.length} rows`, hint: null }, 406);
  });
}
