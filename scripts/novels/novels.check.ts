// Полный роман проходит путь рукописи: импорт, поиск, Word и обратно, архив и обратно (T-49).
// Запускает scripts/check-novels.mjs, каждую проверку отдельным процессом: NOVEL — ключ издания, NOVEL_FILE — его главы.
import { appendFileSync, readFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));

vi.mock('../../src/lib/supabase', () => {
  const from = (table: string) => {
    const rows = () => (db.tables[table] ??= []);
    let keep = (_: Row) => true;
    let result = () => rows().filter(keep);
    const q = {
      select: () => q,
      order: () => q,
      eq: (column: string, value: unknown) => { const prev = keep; keep = (r) => prev(r) && r[column] === value; return q; },
      range: async (a: number, b: number) => ({ data: rows().filter(keep).sort((x, y) => String(x.id).localeCompare(String(y.id))).slice(a, Math.min(b + 1, a + 1000)), error: null }),
      maybeSingle: async () => ({ data: result()[0] ?? null, error: null }),
      single: async () => ({ data: result()[0], error: null }),
      insert: (value: Row | Row[]) => { const list = [value].flat().map((r) => ({ id: `new-${table}`, ...r })); rows().push(...list); result = () => list; return q; },
      update: (patch: Row) => { result = () => rows().filter(keep).map((r) => Object.assign(r, patch)); return q; },
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: result(), error: null }).then(ok),
    };
    return q;
  };
  return { ensureAuthReady: vi.fn(), storagePathFromPublicUrl: () => null, supabase: { from, rpc: async () => ({ data: [], error: null }) } };
});
vi.mock('../../src/lib/offlineStore', async (original) => ({ ...(await original<object>()), listOutboxItems: async () => [] }));

import { Packer } from 'docx';
import type { Node as PmNode } from '@tiptap/pm/model';
import { ARCHIVE_TABLES } from '../../src/lib/bookArchive';
import { buildBookArchive } from '../../src/lib/bookArchiveExport';
import { openArchive, restoreArchive } from '../../src/lib/bookArchiveRestore';
import { findHits, htmlToDoc } from '../../src/lib/bookSearch';
import { buildDocxDocument } from '../../src/lib/exportDocx';
import { findHeroes } from '../../src/lib/findHeroes';
import { mergeHeroes } from '../../src/lib/heroSelection';
import { countedTwice, linkNames, refuse, sameHeroQuestions } from '../../src/lib/sameHero';
import { parseManuscript } from '../../src/lib/importManuscript';
import { analyzeSplits, splitManuscript, type ImportedChapter } from '../../src/lib/importSplit';
import { planLimits } from '../../src/lib/profiles';
import { LABELS } from './labels';

const key = process.env.NOVEL!;
const source = JSON.parse(readFileSync(process.env.NOVEL_FILE!, 'utf8')) as string[][];
const english = key === 'montekristo' || key === 'lie';
const heading = (i: number) => `${english ? 'Chapter' : 'Глава'} ${i + 1}`;
/** Каждая пятая глава делится на сцены. */
const SCENES = 5;
/** Повторные пробелы и табуляцию чужого файла импорт считает вёрсткой и схлопывает (docs/features/editor.md). */
const paragraphs = source.map((paras) => paras.map((p) => p.replace(/[ \t]+/g, ' ')));
const withScenes = (paras: string[], i: number) => {
  const half = Math.floor(paras.length / 2);
  return i % SCENES ? paras : [...paras.slice(0, half), '***', ...paras.slice(half)];
};

const plain = (s: string) => s.replace(/\u00a0/g, ' ');
const blocks = (doc: PmNode) => { const out: string[] = []; doc.forEach((n) => { out.push(n.type.name === 'horizontalRule' ? '***' : plain(n.textContent)); }); return out; };
const split = async (data: ArrayBuffer, name: string) => {
  const parsed = await parseManuscript(data, name);
  return splitManuscript(parsed.units, analyzeSplits(parsed.units, parsed.title).defaultMode, parsed.title);
};
const ms: Record<string, number> = {};
const timed = async <T>(name: string, run: () => T | Promise<T>) => { const t = performance.now(); const r = await run(); ms[name] = Math.round(performance.now() - t); return r; };
const report = (name: string, value: unknown) => appendFileSync(process.env.NOVEL_REPORT!, `${JSON.stringify({ key, name, value })}\n`);

const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Главы, какими их хранит студия. */
const stored = paragraphs.map((paras, i) => ({
  title: heading(i), words: 1, content: withScenes(paras, i).map((p) => (p === '***' ? '<hr>' : `<p>${escape(p)}</p>`)).join(''),
}));

describe(key, () => {
  it('импорт и поиск: главы, абзацы, пробелы и сцены на месте, совпадений столько же, сколько в простом подсчёте', async () => {
    const txt = source.map((paras, i) => [heading(i), ...withScenes(paras, i)].join('\n\n')).join('\n\n');
    const chapters: ImportedChapter[] = await timed('импорт', () => split(new TextEncoder().encode(txt).buffer as ArrayBuffer, 'роман.txt'));
    const docs = chapters.map((c) => htmlToDoc(c.html));
    expect(chapters.map((c) => c.title)).toEqual(source.map((_, i) => heading(i)));
    docs.forEach((doc, i) => {
      expect(blocks(doc), heading(i)).toEqual(withScenes(paragraphs[i].map(plain), i));
    });

    const fold = (s: string) => plain(s).toLowerCase().replaceAll('ё', 'е');
    const texts = docs.map((d) => blocks(d).map(fold));
    await timed('поиск', () => {
      for (const query of LABELS[key].queries) {
        const naive = texts.flat().reduce((n, t) => n + t.split(fold(query)).length - 1, 0);
        expect(naive, query).toBeGreaterThan(0);
        expect(docs.reduce((n, d) => n + findHits(d, query).length, 0), query).toBe(naive);
      }
    });
  });

  it('Word: текст, сцены и оформление те же', async () => {
    const [from, to] = (process.env.NOVEL_SLICE ?? '0-9999').split('-').map(Number);
    const styled = stored.slice(from, to).map((c, i) => ({
      id: `c${i}`, title: c.title, position: i,
      content: i % 3 ? c.content : `<h3>Подзаголовок</h3><p style="text-align: center"><strong>Жирный</strong>, <em>курсив</em> и <u>черта</u></p><p>Два&nbsp; пробела автора</p>${c.content}`,
    }));
    const back = await timed('Word', async () => {
      const file = await buildDocxDocument({ id: 'b', title: 'Роман', author: 'Автор' } as never, styled as never, {
        includeChapterTitles: true, includeTitlePage: false, language: 'ru-RU', includeNotes: false, notes: [], paragraphStyle: 'indent',
      });
      return split(new Uint8Array(await Packer.toBuffer(file)).buffer as ArrayBuffer, 'роман.docx');
    });
    expect(back.map((c) => c.title)).toEqual(styled.map((c) => c.title));
    back.forEach((c, i) => expect(htmlToDoc(c.html).toJSON(), c.title).toEqual(htmlToDoc(styled[i].content).toJSON()));
  });

  it('архив: восстанавливает новую книгу, исходная не меняется', async () => {
    const own = { book_id: 'b', user_id: 'u' };
    db.tables = Object.fromEntries(ARCHIVE_TABLES.map((t) => [t, []]));
    db.tables.books = [{ id: 'b', user_id: 'u', title: 'Роман', author: 'Автор', genres: [], words: 1, imported_words: 1 }];
    db.tables.chapters = stored.map((c, i) => ({ ...own, ...c, id: `c${i}`, status: 'draft', synopsis: '', position: i, created_at: String(i) }));
    const before = structuredClone(db.tables);
    const restored = await timed('архив', async () => {
      const { blob } = await buildBookArchive('b', new Date(0));
      const archive = await openArchive(new File([await blob.arrayBuffer()], 'книга.zip'));
      return (await restoreArchive({ archive, title: 'Копия', userId: 'u', limits: planLimits(true) })).book;
    });
    const list = (id: string) => db.tables.chapters.filter((c) => c.book_id === id).sort((a, b) => Number(a.position) - Number(b.position));
    expect(restored.id).not.toBe('b');
    expect(list(restored.id).map((c) => [c.title, c.content, c.words])).toEqual(list('b').map((c) => [c.title, c.content, c.words]));
    for (const [t, rows] of Object.entries(before)) expect(db.tables[t].filter((r) => r.book_id === 'b' || r.id === 'b'), t).toEqual(rows);
  });

  it('герои: имена и места', async () => {
    const all = await timed('герои', () => findHeroes(paragraphs.map((p) => p.join('\n'))));
    const { cast } = LABELS[key];
    if (cast) {
      const found = await findHeroes(paragraphs.slice(0, cast.chapters).map((p) => p.join('\n')));
      const label = (line: string) => ({ names: line.replace('?', '').split('|'), rare: line.startsWith('?') });
      const check = (place: boolean, lines: string[]) => {
        const labels = lines.map(label);
        const got = found.filter((h) => h.place === place).map((h) => h.name);
        const hits = labels.map((l) => got.filter((name) => l.names.includes(name)));
        return {
          missed: labels.filter((l, i) => !l.rare && !hits[i].length).map((l) => l.names[0]),
          wrong: got.filter((name) => !labels.some((l) => l.names.includes(name))),
          twice: hits.filter((names) => names.length > 1).map((names) => names.join(' = ')),
        };
      };
      const [people, places] = [check(false, cast.people), check(true, cast.places)];
      const now = { missed: [...people.missed, ...places.missed], wrong: [...people.wrong, ...places.wrong], twice: people.twice };
      report(`разметка, первые главы (${cast.chapters}): пропущены`, now.missed);
      report('  ложные', now.wrong);
      report('  один человек под разными именами', now.twice);
      expect(now).toEqual(cast.known);

      // Вопросы «один человек?»: отвечаем по разметке, как ответил бы автор.
      let heroes = found;
      let refused: ReadonlySet<string> = new Set();
      const links = await linkNames(found, paragraphs.slice(0, cast.chapters).map((p) => p.join('\n')));
      const asked = { yes: [] as string[], no: [] as string[] };
      for (let question = sameHeroQuestions(heroes, links)[0]; question; question = sameHeroQuestions(heroes, links, refused)[0]) {
        const { into, from } = question;
        const same = cast.people.map(label).some((l) => l.names.includes(into.name) && l.names.includes(from.name));
        asked[same ? 'yes' : 'no'].push(`${into.name} = ${from.name}`);
        if (same) heroes = mergeHeroes(heroes, from.key, into.key, countedTwice(into, from, links));
        else refused = refuse(refused, question);
      }
      const left = cast.people.map(label).map((l) => heroes.filter((h) => !h.place && l.names.includes(h.name)).map((h) => h.name)).filter((n) => n.length > 1).map((n) => n.join(' = '));
      report('  вопросы «один человек?»: верно', asked.yes);
      report('  вопросы: зря', asked.no);
      report('  не спросили', left);
      expect({ idle: asked.no, left }).toEqual(cast.asks);
    }
    report('герои', all.filter((h) => !h.place).map((h) => `${h.name} ${h.count}`));
    report('места', all.filter((h) => h.place).map((h) => `${h.name} ${h.count}`));
  });

  afterAll(() => report('время', ms));
});
