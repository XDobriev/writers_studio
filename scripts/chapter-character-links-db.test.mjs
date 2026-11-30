// Run with PGLITE_MODULE pointing to a local @electric-sql/pglite installation.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

test('scene membership and POV are independent across existing data, retries and chapters', async () => {
  const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
  const db = new PGlite();
  const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
  const owner = id(1), other = id(2), book = id(3), otherBook = id(4);
  const chapter = id(5), nextChapter = id(6), foreignChapter = id(7);
  const anna = id(8), boris = id(9), clara = id(10), foreignCharacter = id(11), denis = id(12);
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      create table chapters (id uuid primary key, book_id uuid, user_id uuid, content text default '');
      create table characters (id uuid primary key, book_id uuid, user_id uuid, name text, aliases text[] default '{}');
      create table chapter_characters (
        id uuid primary key default gen_random_uuid(), book_id uuid, user_id uuid,
        chapter_id uuid references chapters on delete cascade, character_id uuid references characters on delete cascade,
        auto_detected boolean not null default false, is_pov boolean not null default false,
        unique (chapter_id, character_id)
      );
      grant select, update, delete on chapters to authenticated;
      grant select on characters to authenticated;
      grant select, insert, update, delete on chapter_characters to authenticated;
      alter table chapter_characters enable row level security;
      create policy own_links on chapter_characters to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
      insert into chapters(id,book_id,user_id,content) values
        ('${chapter}','${book}','${owner}','<p>Clara enters.</p>'),
        ('${nextChapter}','${book}','${owner}','<p>С &nbsp; Фёдором пришёл Борисов.</p>'),
        ('${foreignChapter}','${otherBook}','${other}','');
      insert into characters (id, book_id, user_id, name, aliases) values
        ('${anna}','${book}','${owner}','Анна','{}'),('${boris}','${book}','${owner}','Борис','{}'),
        ('${clara}','${book}','${owner}','Clara','{}'),('${foreignCharacter}','${otherBook}','${other}','Другой','{}'),
        ('${denis}','${book}','${owner}','Денис',array['Федор']);
      insert into chapter_characters (chapter_id, character_id, book_id, user_id, is_pov) values
        ('${chapter}','${anna}','${book}','${owner}',false),
        ('${chapter}','${boris}','${book}','${owner}',true),
        ('${nextChapter}','${denis}','${book}','${owner}',true);
      update chapter_characters set auto_detected = true where character_id = '${boris}';
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261130120000_chapter_character_links.sql', import.meta.url), 'utf8'));
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${owner}'`);
    const change = (ids, character, link, enabled, replace = false, previousPov = null) => db.query(
      'select change_chapter_character_links($1::uuid[], $2, $3, $4, $5, $6)', [ids, character, link, enabled, replace, previousPov],
    );
    const links = async () => (await db.query(
      'select chapter_id, character_id, auto_detected, manually_added, is_pov from chapter_characters order by chapter_id, character_id',
    )).rows.map((row) => Object.values(row));
    assert.deepEqual((await db.query(
      'select auto_detected, manually_added, is_pov from chapter_characters where chapter_id = $1 and character_id = $2',
      [nextChapter, denis],
    )).rows, [{ auto_detected: true, manually_added: false, is_pov: true }]);
    await change([nextChapter], denis, 'pov', false);
    assert.deepEqual((await db.query(
      'select is_pov from chapter_characters where chapter_id = $1 and character_id = $2',
      [nextChapter, denis],
    )).rows, [{ is_pov: false }]);
    await db.query('delete from chapter_characters where chapter_id = $1 and character_id = $2', [nextChapter, denis]);
    await db.query('select sync_character_chapters($1, $2, $3)', [clara, book, ['Clara']]);
    assert.deepEqual(await links(), [
      [chapter, anna, false, true, false], [chapter, boris, false, false, true], [chapter, clara, true, false, false],
    ]);
    await change([chapter], anna, 'pov', true);
    await change([chapter], clara, 'pov', true, false, anna);
    await change([chapter], clara, 'pov', true, false, anna);
    await assert.rejects(change([chapter], denis, 'pov', true, false, anna), { code: '40001' });
    assert.deepEqual(await links(), [
      [chapter, anna, false, true, false], [chapter, boris, false, false, true], [chapter, clara, true, false, true],
    ]);
    await change([chapter], anna, 'pov', true, true);
    await change([chapter], anna, 'pov', false);
    await change([chapter], clara, 'manual', true);
    await change([chapter], clara, 'manual', true);
    assert.deepEqual(await links(), [[chapter, anna, false, true, false], [chapter, clara, true, true, false]]);
    await change([chapter], anna, 'pov', true);
    await db.query('delete from chapter_characters where chapter_id = $1 and is_pov and not auto_detected', [chapter]);
    await db.query('delete from chapter_characters where chapter_id = $1 and auto_detected and not is_pov', [chapter]);
    assert.deepEqual(await links(), [[chapter, anna, false, true, false], [chapter, clara, false, true, false]]);
    await change([chapter], clara, 'manual', false);
    await change([chapter, nextChapter], clara, 'pov', true, true);
    await db.query('update chapters set content = $1 where id = $2', ['<p>Someone enters.</p>', chapter]);
    await db.query('select sync_character_chapters($1, $2, $3)', [clara, book, ['Clara']]);
    await change([chapter], clara, 'pov', false);
    assert.deepEqual(await links(), [[chapter, anna, false, true, false], [nextChapter, clara, false, false, true]]);
    await assert.rejects(change([chapter, foreignChapter], anna, 'pov', true, true), /not accessible/);
    await assert.rejects(change([chapter], foreignCharacter, 'manual', true), /not accessible/);
    await change([chapter], anna, 'manual', false);
    assert.deepEqual(await links(), [[nextChapter, clara, false, false, true]]);
    await change([nextChapter], clara, 'manual', true);
    await db.query('delete from chapters where id = $1', [nextChapter]);
    assert.deepEqual(await links(), []);
    await db.exec('set role anon');
    assert.equal((await db.query('select chapter_character_links_ready() as ready')).rows[0].ready, true);
    await assert.rejects(change([chapter], anna, 'manual', true), /permission denied/);
  } finally {
    await db.close();
  }
});
