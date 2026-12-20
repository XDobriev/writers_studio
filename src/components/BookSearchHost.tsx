// Держит окно поиска на страницах книги. Само окно с разбором текстов грузится при первом открытии.
import { lazy, Suspense, useEffect, useState } from 'react';
import { useLocation, useMatch } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { closeBookSearch, openBookSearch, useBookSearchOpen } from '../lib/bookSearchStore';
import { isBookSearchShortcut } from '../lib/shortcuts';

const BookSearchDialog = lazy(() => import('./BookSearchDialog'));

// «Фокус» и «Сплит» поиска не имеют.
const SECTIONS = new Set([undefined, 'editor', 'outline', 'corkboard', 'map', 'timeline', 'characters', 'notes', 'export']);

export default function BookSearchHost() {
  const { session, isOfflineSession } = useAuth();
  const match = useMatch('/books/:id/:section?');
  const { pathname, search } = useLocation();
  const requested = useBookSearchOpen();
  const [used, setUsed] = useState(false);

  const bookId = match && SECTIONS.has(match.params.section) && (session || isOfflineSession)
    ? match.params.id
    : undefined;
  const open = requested && bookId !== undefined;
  const inEditor = match?.params.section === 'editor';

  useEffect(() => { if (open) setUsed(true); }, [open]);
  // Ушли со страницы («назад», ссылка) — окно не переезжает следом.
  useEffect(() => { closeBookSearch(); }, [pathname]);
  useEffect(() => { if (requested && !bookId) closeBookSearch(); }, [requested, bookId]);

  useEffect(() => {
    if (!bookId) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isBookSearchShortcut(event, inEditor)) return;
      // Поверх другого окна поиск оказался бы под ним.
      if (!open && document.querySelector('[aria-modal="true"]')) return;
      // И повтор удерживаемой клавиши забираем: иначе поверх окна открылся бы поиск браузера.
      event.preventDefault();
      if (!event.repeat) openBookSearch();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [bookId, open, inEditor]);

  if (!bookId || (!used && !open)) return null;
  const params = new URLSearchParams(search);
  return (
    <Suspense fallback={null}>
      <BookSearchDialog
        key={bookId}
        bookId={bookId}
        open={open}
        onClose={closeBookSearch}
        openChapterId={inEditor && !params.get('draft') ? params.get('chapter') : null}
        openDraftId={inEditor ? params.get('draft') : null}
      />
    </Suspense>
  );
}
