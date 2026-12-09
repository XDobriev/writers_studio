-- Демо-книги, заведённые до B-14, показывают выдуманные счётчики: пустые главы — тысячи слов,
-- первая — 4720 вместо 370. Исправляются только числа и только там, где автор главу не трогал
-- (после любой правки редактор сам записывает настоящее число). Тексты не меняются.
-- books.words пересчитывает триггер chapters_recount_book_words.
--
-- ROLLBACK: не нужен — прежние числа не соответствовали тексту.

update public.chapters c
   set words = 0
  from public.books b
 where b.id = c.book_id
   and b.is_sample
   and c.content = ''
   and c.words > 0;

update public.chapters c
   set words = 370
  from public.books b
 where b.id = c.book_id
   and b.is_sample
   and c.words = 4720
   and c.content like '%Корна исчезла за одну ночь%';
