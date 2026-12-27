// Из учебной книги к своей: тихая строка внизу бокового меню, пока своей книги нет.
// Признак читаем полем: isSampleBook тянет за собой тексты всего примера, а меню есть на каждой странице книги.
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useBooks } from '../lib/queries';
import type { Book } from '../lib/supabase';

export function OwnBookInvite({ book }: { book: Book }) {
  const { user } = useAuth();
  const sample = book.is_sample === true && book.user_id === user?.id;
  const { data: books } = useBooks(sample ? user?.id : undefined);
  // Полка приходит вместе с чужими книгами, куда человека пригласили.
  if (!sample || !books || books.some((b) => b.user_id === user?.id && !b.is_sample)) return null;

  return (
    <div className="sb-own-book">
      <span>Учебная книга</span>
      <Link to="/books?fork=true" className="btn btn--sm">Начать свою</Link>
    </div>
  );
}
