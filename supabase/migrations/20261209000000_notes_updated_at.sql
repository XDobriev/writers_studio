-- L-18: у заметки нет версии строки, поэтому правку с другого устройства нельзя
-- отличить в момент записи. Клиент перечитывает строку и пишет по условию на updated_at,
-- как у персонажей, событий и локаций. Без этой колонки он тоже работает, но без условия.
-- Существующие строки получают время применения миграции; данные не меняются.

alter table public.notes
  add column if not exists updated_at timestamptz not null default now();

drop trigger if exists notes_touch_updated_at on public.notes;
create trigger notes_touch_updated_at
  before update on public.notes
  for each row execute function public.touch_updated_at();
