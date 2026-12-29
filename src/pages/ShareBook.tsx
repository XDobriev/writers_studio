import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { isBlankChapterHtml, sanitizeChapterHtml } from '../lib/sanitizeChapter';
import { supabase } from '../lib/supabase';
import type { Book } from '../lib/supabase';
import { LogoMark } from '../components/LogoMark';
import { toUserMessage } from '../lib/errors';
import { usePageMeta } from '../lib/usePageMeta';
import { useResponsive } from '../lib/useResponsive';

interface Chapter {
  id: string;
  title: string;
  position: number;
  content: string;
  words: number;
}

type State = 'loading' | 'found' | 'not_found' | 'error';

// Где читатель остановился — на его устройстве. Ключ по id книги, а не по токену: токен открывает рукопись.
const readingKey = (bookId: string) => `sharedChapter_${bookId}`;
function readChapter(bookId: string): string | null {
  try { return localStorage.getItem(readingKey(bookId)); } catch { return null; } // хранилище запрещено — с первой главы
}
function rememberChapter(bookId: string, chapterId: string) {
  try { localStorage.setItem(readingKey(bookId), chapterId); } catch { /* не запомнили — читать это не мешает */ }
}

export default function ShareBook() {
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<State>('loading');
  const [book, setBook] = useState<Book | null>(null);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [reason, setReason] = useState('');
  const { isMobile } = useResponsive();

  // Расшаренная рукопись не должна попасть в поисковую выдачу, даже если ссылка утекла.
  // path без токена: canonical не должен раскрывать доступ к книге.
  usePageMeta({
    title: 'Рукопись — Авторская студия',
    description: 'Книга, которой поделился автор в Авторской студии.',
    path: '/share',
    noindex: true,
  });

  useEffect(() => {
    if (!token) { setState('not_found'); return; }

    let cancelled = false;
    async function load(p_token: string) {
      const { data, error } = await supabase.rpc('get_shared_book', { p_token });

      if (cancelled) return;
      // 22P02: в ссылке не uuid — её обрезали при копировании, повторять незачем
      if (error && error.code !== '22P02') {
        setReason(toUserMessage(error, 'Сервер не ответил. Попробуйте ещё раз.'));
        setState('error');
        return;
      }
      if (error || !data) { setState('not_found'); return; }

      const { book: bookData, chapters: chapData } = data as unknown as { book: Book; chapters: Chapter[] };
      setBook(bookData);
      const chaps = chapData ?? [];
      setChapters(chaps);
      const stopped = readChapter(bookData.id);
      if (chaps.length > 0) setActiveId((chaps.find(c => c.id === stopped) ?? chaps[0]).id);
      setState('found');
    }

    load(token);
    return () => { cancelled = true; };
  }, [token, attempt]);

  // С начала: иначе «Следующая» под текстом открывала бы новую главу на её последних строках.
  function openChapter(id: string) {
    setActiveId(id);
    if (book) rememberChapter(book.id, id);
    window.scrollTo({ top: 0, behavior: 'instant' }); // в CSS включена плавная: тысячи пикселей листались бы на глазах
  }

  if (state === 'loading') {
    return (
      <div className="as" style={{ height: '100dvh', display: 'grid', placeItems: 'center', background: 'var(--bg-deep)' }}>
        <span style={{ font: '400 0.875rem var(--font-ui)', color: 'var(--ink-4)' }}>Загрузка…</span>
      </div>
    );
  }

  if (state === 'not_found') {
    return (
      <div className="as" style={{ height: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 0, background: 'var(--bg-deep)' }}>
        <div style={{ font: '300 6rem/1 var(--font-serif)', color: 'var(--ink-4)' }}>404</div>
        <div style={{ font: '400 1rem var(--font-serif)', color: 'var(--ink-2)', marginTop: 16, padding: '0 24px', textAlign: 'center' }}>Ссылка недействительна или доступ отключён</div>
        <Link to="/" className="tap-area" style={{ marginTop: 24, font: '400 0.8125rem var(--font-ui)', color: 'var(--ink-3)', textDecoration: 'underline' }}>
          Авторская студия
        </Link>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="as" style={{ height: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 0, background: 'var(--bg-deep)' }}>
        <div style={{ font: '300 6rem/1 var(--font-serif)', color: 'var(--ink-4)' }}>!</div>
        <div style={{ font: '400 1rem var(--font-serif)', color: 'var(--ink-2)', marginTop: 16, padding: '0 24px', textAlign: 'center' }}>Не удалось загрузить книгу</div>
        <div style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', marginTop: 8, padding: '0 24px', textAlign: 'center' }}>{reason}</div>
        <button type="button" className="btn btn--primary" style={{ marginTop: 20 }} onClick={() => { setState('loading'); setAttempt(a => a + 1); }}>
          Повторить
        </button>
        <Link to="/" className="tap-area" style={{ marginTop: 24, font: '400 0.8125rem var(--font-ui)', color: 'var(--ink-3)', textDecoration: 'underline' }}>
          На главную
        </Link>
      </div>
    );
  }

  const active = chapters.find(c => c.id === activeId) ?? null;
  const html = active ? sanitizeChapterHtml(active.content ?? '') : '';
  const meta = [book?.author, book?.genre].filter(Boolean).join(' · ');

  return (
    <div className="as doc-page" style={{ minHeight: '100dvh', background: 'var(--bg-deep)', display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <header style={{ borderBottom: '1px solid var(--border-soft)', background: 'var(--bg)', position: 'sticky', top: 0, zIndex: 'var(--z-dropdown)' }}>
        <div style={{ maxWidth: 760, margin: '0 auto', padding: '0 24px', display: 'flex', alignItems: 'center', gap: 12, height: 48 }}>
          <Link to="/" className="tap-area" aria-label="Авторская студия" style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, padding: '12px 0', margin: '-12px 0' }}>
            <LogoMark size={16} />
          </Link>
          <div style={{ width: 1, height: 16, background: 'var(--border-soft)', flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ font: '500 var(--fs-ui) var(--font-ui)', color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {book?.title}
            </div>
            {meta && (
              <div style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-4)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{meta}</div>
            )}
          </div>
          <Link to="/" className="tap-area" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)', whiteSpace: 'nowrap', textDecoration: 'none', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-6)', padding: '4px 10px' }}>
            Открыть студию
          </Link>
        </div>
      </header>

      <div style={{ flex: 1, display: 'flex', flexDirection: isMobile ? 'column' : 'row', maxWidth: 1040, margin: '0 auto', width: '100%', padding: isMobile ? '0 16px 48px' : '0 24px 48px', gap: isMobile ? 0 : 32 }}>
        {/* Chapter list: на телефоне колонка глав оставляла тексту 40–95 px, поэтому там выпадающий список */}
        {chapters.length > 1 && (isMobile ? (
          <nav aria-label="Главы книги" style={{ paddingTop: 16 }}>
            <select
              className="input"
              aria-label="Глава"
              value={activeId ?? ''}
              onChange={e => openChapter(e.target.value)}
            >
              {chapters.map((c, i) => (
                <option key={c.id} value={c.id}>{i + 1}. {c.title || 'Без названия'}</option>
              ))}
            </select>
          </nav>
        ) : (
          <nav aria-label="Главы книги" style={{ flexShrink: 0, width: 200, paddingTop: 32 }}>
            <div style={{ position: 'sticky', top: 72, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div style={{ font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-4)', padding: '0 8px 8px' }}>
                Главы
              </div>
              {chapters.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  aria-current={activeId === c.id ? true : undefined}
                  onClick={() => openChapter(c.id)}
                  style={{
                    display: 'flex', alignItems: 'baseline', gap: 8, padding: '5px 8px',
                    background: activeId === c.id ? 'var(--surface)' : 'transparent',
                    border: 'none', borderRadius: 5, cursor: 'pointer', textAlign: 'left', width: '100%',
                  }}
                >
                  <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-4)', flexShrink: 0 }}>
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span style={{
                    font: activeId === c.id ? '500 12px var(--font-ui)' : '400 12px var(--font-ui)',
                    color: activeId === c.id ? 'var(--ink)' : 'var(--ink-2)',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  }}>
                    {c.title || 'Без названия'}
                  </span>
                </button>
              ))}
            </div>
          </nav>
        ))}

        {/* Content */}
        <main style={{ flex: 1, minWidth: 0, paddingTop: isMobile ? 24 : 40 }}>
          {chapters.length === 0 ? (
            <div style={{ font: '400 0.875rem var(--font-ui)', color: 'var(--ink-4)', textAlign: 'center', paddingTop: 64 }}>
              В этой книге пока нет глав.
            </div>
          ) : active ? (
            <>
              <h1 style={{ font: '600 var(--fs-display-sm) var(--font-serif)', color: 'var(--ink)', marginBottom: 28, letterSpacing: '-0.01em', overflowWrap: 'anywhere' }}>
                {active.title || 'Без названия'}
              </h1>
              {isBlankChapterHtml(html) ? (
                <p style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', margin: 0 }}>В этой главе пока нет текста.</p>
              ) : (
                <div
                  className="tiptap"
                  style={{ font: '400 var(--fs-title)/1.75 var(--font-serif)', color: 'var(--ink)', maxWidth: 640, overflowWrap: 'anywhere' }}
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 40, paddingTop: 24, borderTop: '1px solid var(--border-soft)' }}>
                {chapters.findIndex(c => c.id === activeId) > 0 && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => {
                      const idx = chapters.findIndex(c => c.id === activeId);
                      if (idx > 0) openChapter(chapters[idx - 1].id);
                    }}
                  >
                    ← Предыдущая
                  </button>
                )}
                {chapters.findIndex(c => c.id === activeId) < chapters.length - 1 && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => {
                      const idx = chapters.findIndex(c => c.id === activeId);
                      if (idx < chapters.length - 1) openChapter(chapters[idx + 1].id);
                    }}
                  >
                    Следующая →
                  </button>
                )}
              </div>
            </>
          ) : null}
        </main>
      </div>

      {/* Footer */}
      <footer style={{ borderTop: '1px solid var(--border-soft)', padding: '16px 24px', textAlign: 'center' }}>
        <span style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-4)' }}>
          Создано в{' '}
          <Link to="/" className="tap-area" style={{ color: 'var(--ink-3)', textDecoration: 'underline' }}>Авторской студии</Link>
        </span>
      </footer>
    </div>
  );
}
