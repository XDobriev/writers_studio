begin;

do $$
declare
  author_id uuid := gen_random_uuid();
  book uuid := gen_random_uuid();
  chapter uuid := gen_random_uuid();
  first_edit uuid := gen_random_uuid();
  second_edit uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (author_id, 'writing-replay@example.test');
  insert into public.books (id, user_id, title) values (book, author_id, 'Replay');
  insert into public.chapters (id, book_id, user_id) values (chapter, book, author_id);
  perform set_config('request.jwt.claim.sub', author_id::text, true);

  -- Simulate the second transport arriving first. Replays can arrive after later edits.
  perform public.record_writing_progress_once(book, current_date, 'chapter', chapter, 3, second_edit);
  perform public.record_writing_progress_once(book, current_date, 'chapter', chapter, 10, first_edit);
  perform public.record_writing_progress_once(book, current_date, 'chapter', chapter, 3, second_edit);
  if public.record_writing_progress_once(book, current_date, 'chapter', chapter, 10, first_edit) <> 13 then
    raise exception 'regular save and keepalive counted a delta twice';
  end if;
  if (select written_words from public.writing_snapshots where book_id = book and date = current_date) is distinct from 13 then
    raise exception 'snapshot did not retain the deduplicated total';
  end if;
  if public.record_writing_progress(book, current_date, 'chapter', chapter, -2) <> 11 then
    raise exception 'legacy five-argument client failed';
  end if;

  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin
    perform public.record_writing_progress_once(book, current_date, 'chapter', chapter, 10, first_edit);
    raise exception 'foreign user could replay an operation';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', author_id::text, true);
  first_edit := gen_random_uuid();
  begin
    perform public.record_writing_progress_once(book, current_date, 'chapter', chapter, 500001, first_edit);
    raise exception 'invalid delta was accepted';
  exception when invalid_parameter_value then null;
  end;
  if public.record_writing_progress_once(book, current_date, 'chapter', chapter, 1, first_edit) <> 12 then
    raise exception 'failed transaction consumed its operation id';
  end if;
  if has_function_privilege('anon', 'public.record_writing_progress_once(uuid,date,text,uuid,integer,uuid)', 'execute')
    or not has_function_privilege('authenticated', 'public.record_writing_progress_once(uuid,date,text,uuid,integer,uuid)', 'execute') then
    raise exception 'unexpected RPC privileges';
  end if;
end;
$$;

rollback;
