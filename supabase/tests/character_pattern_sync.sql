-- Проверка sync_character_chapters_by_pattern: тот же шаблон, что строит клиент
-- (src/lib/characterMatching.ts; совпадение закреплено в characterPatternSql.test.ts),
-- должен одинаково работать в Postgres. Запускать в изолированном окружении.
begin;

create or replace function pg_temp.act(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

do $$
declare
  o uuid := gen_random_uuid();
  s uuid := gen_random_uuid();
  book uuid; mira uuid; manual_ch uuid; got text; bad text;
  -- name «Мира Ветрова», aliases «Д. Ватсон», «рыжая»
  pattern text := $p$(?:(?:М[иИ][рР][оО][йЙ]|М[иИ][рР][оО][юЮ]|М[иИ][рР][аА]|М[иИ][рР][ыЫ]|М[иИ][рР][еёЕЁ]|М[иИ][рР][уУ])[\s«»"()]+(?:В[еёЕЁ][тТ][рР][оО][вВ][оО][йЙ]|В[еёЕЁ][тТ][рР][оО][вВ][оО][юЮ]|В[еёЕЁ][тТ][рР][оО][вВ][аА]|В[еёЕЁ][тТ][рР][оО][вВ][уУ])|(?:Д)\.?\s*(?:В[аА][тТ][сС][оО][нН][оО][мМ]|В[аА][тТ][сС][оО][нН][аА]|В[аА][тТ][сС][оО][нН][уУ]|В[аА][тТ][сС][оО][нН][еёЕЁ]|В[аА][тТ][сС][оО][нН])|В[еёЕЁ][тТ][рР][оО][вВ][оО][йЙ]|В[еёЕЁ][тТ][рР][оО][вВ][оО][юЮ]|В[еёЕЁ][тТ][рР][оО][вВ][аА]|В[еёЕЁ][тТ][рР][оО][вВ][уУ]|[рР][ыЫ][жЖ][аА][а-яА-ЯёЁa-zA-Z]{0,4}|М[иИ][рР][аА])$p$;
begin
  insert into auth.users (id, email) values
    (o, 'o-' || o || '@example.test'), (s, 's-' || s || '@example.test');
  insert into public.profiles (user_id) values (o), (s) on conflict (user_id) do nothing;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Мира Ветрова') returning id into mira;

  -- title = ожидаемый результат: «+» персонаж найден, «-» нет
  insert into public.chapters (book_id, user_id, title, content) values
    (book, o, '+часть', '<p><strong>Мира</strong> вошла.</p>'),
    (book, o, '+фамилия в падеже', '<p>Был у Ветровой.</p>'),
    (book, o, '+полное имя через nbsp', '<p>Миры&nbsp;Ветровой не было.</p>'),
    (book, o, '+инициал', '<p>Позвали Д. Ватсона.</p>'),
    (book, o, '+строчное прозвище', '<p>Рыжая молчала.</p>'),
    -- B-42: тег внутри слова не разрывает его (как htmlToText в браузере), тег между блоками — граница
    (book, o, '+тег внутри слова', '<p>Ми<em>ра</em> вошла.</p>'),
    (book, o, '+тег-подсказка внутри слова', '<p><span class="spell">Ветр</span>овой не было.</p>'),
    (book, o, '-абзацы склеены', '<p>Ветров</p><p>а</p>'),
    (book, o, '-перенос строки', '<p>Ветров<br>а</p>'),
    (book, o, '-пункты списка склеены', '<ul><li>Ветров</li><li>а</li></ul>'),
    (book, o, '-со строчной', '<p>Конец мира.</p>'),
    (book, o, '-чужое слово', '<p>Подуло Ветром.</p>'),
    (book, o, '-внутри слова', '<p>Эмира Ветровая.</p>'),
    (book, o, '-рядом с нерусской буквой', '<p>ӘМира, Ветроваі.</p>'),
    (book, o, '-пусто', '<p>Тишина.</p>');
  select id into manual_ch from public.chapters where book_id = book and title = '-пусто';
  perform public.change_chapter_character_links(array[manual_ch], mira, 'manual', true);

  perform public.sync_character_chapters_by_pattern(mira, book, pattern);
  reset role;

  select string_agg(c.title, ', ') into got
  from public.chapters c
  left join public.chapter_characters l on l.chapter_id = c.id and l.character_id = mira and l.auto_detected
  where c.book_id = book and (l.chapter_id is not null) <> (c.title like '+%');
  if got is not null then raise exception 'pattern sync mismatch: %', got; end if;

  -- посторонний ничего не меняет
  perform pg_temp.act(s);
  perform public.sync_character_chapters_by_pattern(mira, book, '');
  reset role;
  if (select count(*) from public.chapter_characters where character_id = mira and auto_detected) <> 7 then
    raise exception 'stranger changed links';
  end if;

  -- L-28: обратные ссылки и опережающие проверки занимают базу на всё время запроса
  perform pg_temp.act(o);
  foreach bad in array array[
    $q$(.*)(.*)(.*)\1\2\3\1\2\3[0-9]x$q$,
    $q$((?=.*а).)*щ$q$,
    $q$(?!а)б$q$,
    $q$(?<=а)б$q$,
    $q$(а{1,200}){1,200}б$q$,
    '(' || repeat('(а|б|а*б*)*', 300) || ')щ',   -- обычные повторы занимали базу так же
    $q$(а+)+б$q$,
    $q$(а?|б?)(а?|б?)щ$q$,
    $q$\\.?а$q$,                                  -- повтор, спрятанный за экранированной чертой
    $q$\(?:а$q$,
    repeat('а', 100001)
  ] loop
    begin
      perform public.sync_character_chapters_by_pattern(mira, book, bad);
      raise exception 'pattern accepted: %', left(bad, 40);
    exception when invalid_parameter_value then null;
    end;
  end loop;
  -- длинный, но обычный шаблон (много прозвищ) проходит и связи не меняет
  perform public.sync_character_chapters_by_pattern(mira, book, pattern || repeat('|Прозвище', 1000));
  reset role;
  if (select count(*) from public.chapter_characters where character_id = mira and auto_detected) <> 7 then
    raise exception 'long ordinary pattern: links changed';
  end if;

  -- пустой шаблон снимает найденные связи, ручная остаётся
  perform pg_temp.act(o);
  perform public.sync_character_chapters_by_pattern(mira, book, '');
  reset role;
  if (select count(*) from public.chapter_characters where character_id = mira) <> 1
     or not exists (select 1 from public.chapter_characters
                     where character_id = mira and chapter_id = manual_ch and manually_added) then
    raise exception 'empty pattern: wrong rows left';
  end if;
end $$;

-- B-41: апостроф в имени (любой из трёх знаков) и слово-звание как прозвище, по падежам.
-- Шаблон — тот, что строит клиент для «Шарль д’Артаньян» с прозвищем «старик».
do $$
declare
  o uuid := gen_random_uuid();
  book uuid; ch uuid; got text;
  pattern text := $a$(?:(?:Ш[аА][рР][лЛ][еёЕЁ][мМ]|Ш[аА][рР][лЛ][ьЬ][юЮ]|Ш[аА][рР][лЛ][ьЬ]|Ш[аА][рР][лЛ][яЯ]|Ш[аА][рР][лЛ][юЮ]|Ш[аА][рР][лЛ][еёЕЁ]|Ш[аА][рР][лЛ][иИ])[\s«»"()]+(?:[дД]['’ʼ][аА][рР][тТ][аА][нН][ьЬ][яЯ][нН])|(?:[сС][тТ][аА][рР][иИ][кК][оО][мМ]|[сС][тТ][аА][рР][иИ][кК][аА]|[сС][тТ][аА][рР][иИ][кК][уУ]|[сС][тТ][аА][рР][иИ][кК][еёЕЁ]|[сС][тТ][аА][рР][иИ][кК])|Ш[аА][рР][лЛ][еёЕЁ][мМ]|Ш[аА][рР][лЛ][ьЬ][юЮ]|Ш[аА][рР][лЛ][ьЬ]|Ш[аА][рР][лЛ][яЯ]|Ш[аА][рР][лЛ][юЮ]|Ш[аА][рР][лЛ][еёЕЁ]|Ш[аА][рР][лЛ][иИ])$a$;
begin
  insert into auth.users (id, email) values (o, 'o-' || o || '@example.test');
  insert into public.profiles (user_id) values (o) on conflict (user_id) do nothing;

  perform pg_temp.act(o);
  insert into public.books (user_id, title) values (o, 'Книга') returning id into book;
  insert into public.characters (book_id, user_id, name) values (book, o, 'Шарль д’Артаньян') returning id into ch;

  insert into public.chapters (book_id, user_id, title, content) values
    (book, o, '+апостроф-штрих', '<p>Пришёл Шарль д’Артаньян.</p>'),
    (book, o, '+апостроф прямой', '<p>Пришёл Шарль д''Артаньян.</p>'),
    (book, o, '+апостроф-модификатор', '<p>Пришёл Шарль дʼАртаньян.</p>'),
    (book, o, '+звание в падеже', '<p>Он поговорил со стариком.</p>'),
    (book, o, '+имя в падеже', '<p>Позвали Шарля.</p>'),
    (book, o, '-похожее слово', '<p>Старый дом, старт и стараясь.</p>'),
    (book, o, '-без апострофа', '<p>Дартаньян не пришёл.</p>'),
    (book, o, '-пусто', '<p>Тишина.</p>');

  perform public.sync_character_chapters_by_pattern(ch, book, pattern);
  reset role;

  select string_agg(c.title, ', ') into got
  from public.chapters c
  left join public.chapter_characters l on l.chapter_id = c.id and l.character_id = ch and l.auto_detected
  where c.book_id = book and (l.chapter_id is not null) <> (c.title like '+%');
  if got is not null then raise exception 'apostrophe/title pattern mismatch: %', got; end if;
end $$;

rollback;
