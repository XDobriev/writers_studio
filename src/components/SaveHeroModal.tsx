import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getBookContentCounts } from '../lib/books';
import { toUserMessage } from '../lib/errors';
import { saveHeroToBook } from '../lib/heroToBook';
import type { HeroDraft } from '../lib/pendingHero';
import { isPlanLimitError, type PlanLimits } from '../lib/profiles';
import type { Character } from '../lib/characters';
import type { Book } from '../lib/supabase';
import { Dialog } from './Dialog';
import { ErrorBanner } from './ErrorBanner';

const NEW_BOOK = 'new';

interface Props {
  draft: HeroDraft | null;
  userId: string | undefined;
  /** Свои книги без учебной. */
  books: Book[];
  limits: PlanLimits;
  cover: string;
  onClose: () => void;
  onSaved: (hero: Character, newBook: Book | null) => void;
  /** Часть работы могла дойти до сервера: полку нужно перечитать. */
  onFailed: () => void;
  onNeedUpgrade: () => void;
}

/** «Куда сохранить героя»: после входа из анкеты. До подтверждения ничего не создаётся. */
export function SaveHeroModal({ draft, userId, books, limits, cover, onClose, onSaved, onFailed, onNeedUpgrade }: Props) {
  const canCreateBook = books.length < limits.maxBooks;
  const [chosen, setChosen] = useState<string | null>(null);
  const target = chosen && (chosen === NEW_BOOK ? canCreateBook : books.some((b) => b.id === chosen))
    ? chosen
    : books[0]?.id ?? NEW_BOOK;
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Книги, где бесплатные три героя уже заняты. */
  const [fullBooks, setFullBooks] = useState<readonly string[]>([]);
  const [downloading, setDownloading] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const isFull = fullBooks.includes(target);
  const open = draft !== null;
  // Имя не пропадает, пока окно гаснет.
  const heroName = useRef('');
  if (draft) heroName.current = draft.sheet.name.trim();
  const maxCharacters = limits.maxCharacters;

  useEffect(() => {
    if (!open || target === NEW_BOOK || !Number.isFinite(maxCharacters)) return;
    let left = false;
    // Не узнали число героев — решит сервер при сохранении.
    getBookContentCounts(target).then(({ characters }) => {
      if (!left && characters >= maxCharacters) setFullBooks((prev) => [...prev, target]);
    }).catch(() => undefined);
    return () => { left = true; };
  }, [open, target, maxCharacters]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft || !userId || saving || isFull) return;
    if (target === NEW_BOOK && !title.trim()) {
      setError('Впишите название книги. Его можно поменять позже.');
      titleRef.current?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { hero, book } = await saveHeroToBook({
        userId, draft, target: target === NEW_BOOK ? { title, cover } : { bookId: target },
      });
      onSaved(hero, book);
    } catch (err) {
      const limited = isPlanLimitError(err);
      if (limited && target !== NEW_BOOK) setFullBooks((prev) => [...prev, target]);
      else if (limited) setError('На бесплатном тарифе одна своя книга, и она уже есть. Обновите страницу и выберите её.');
      else setError(toUserMessage(err, 'Герой не сохранился. Анкета цела, попробуйте ещё раз.'));
      onFailed();
    } finally {
      setSaving(false);
    }
  };

  const download = async () => {
    if (!draft || downloading) return;
    setDownloading(true);
    setError(null);
    try {
      const [{ buildSheetDocx }, { sheetFileName }, { triggerDownload }] = await Promise.all([
        import('../lib/characterSheetDocx'), import('../lib/characterSheet'), import('../lib/download'),
      ]);
      triggerDownload(await buildSheetDocx(draft.sheet), sheetFileName(draft.sheet));
    } catch {
      setError('Файл не скачался. Проверьте связь и попробуйте ещё раз.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => { if (!saving) onClose(); }} labelledBy="save-hero-title" width={440} initialFocusRef={titleRef}>
      <form className="save-hero ym-hide-content" onSubmit={(e) => void submit(e)} noValidate>
        <div>
          <h2 id="save-hero-title" className="dialog__title">Куда сохранить героя</h2>
          <p className="dialog__desc">{heroName.current} станет карточкой в вашей книге.</p>
        </div>
        {books.length > 0 && (
          <label>
            Книга
            <select className="input" value={target} disabled={saving} onChange={(e) => { setChosen(e.target.value); setError(null); }}>
              {books.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
              {canCreateBook && <option value={NEW_BOOK}>Новая книга</option>}
            </select>
          </label>
        )}
        {target === NEW_BOOK && (
          <label>
            Название новой книги
            <input ref={titleRef} className="input" value={title} maxLength={200} disabled={saving} autoComplete="off"
              onChange={(e) => { setTitle(e.target.value); setError(null); }} />
          </label>
        )}
        {isFull && (
          <p className="save-hero__limit" role="status">
            В этой книге уже {maxCharacters} героя, больше на бесплатном тарифе не помещается. Анкета останется
            в этом браузере, её можно скачать. Без ограничений героев ведут в Pro.
          </p>
        )}
        {error && <ErrorBanner message={error} size="sm" />}
        <div className="dialog__actions">
          <button type="button" className="btn" onClick={onClose} disabled={saving}>Не сейчас</button>
          {isFull ? (
            <>
              <button type="button" className="btn" onClick={() => void download()} disabled={downloading}>Скачать DOCX</button>
              <button type="button" className="btn btn--primary" onClick={onNeedUpgrade}>Подробнее о Pro</button>
            </>
          ) : (
            <button type="submit" className="btn btn--primary" disabled={saving} aria-busy={saving}>
              {saving ? 'Сохраняем…' : 'Сохранить героя'}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
