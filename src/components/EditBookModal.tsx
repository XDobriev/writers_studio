import { useEffect, useRef, useState } from 'react';
import { Dialog } from './Dialog';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { ErrorBanner } from './ErrorBanner';
import { GenrePicker } from './GenrePicker';
import { CoverPicker } from './CoverPicker';
import { parseBookGoal } from '../lib/continueWriting';
import { toUserMessage } from '../lib/errors';
import type { Book } from '../lib/supabase';

/** Только то, что автор поменял: пустая обложка или автор книги не должны стать значением по умолчанию (B-71). */
export type BookPassportPatch = Partial<Pick<Book, 'title' | 'author' | 'goal' | 'cover'> & { genres: string[] }>;

interface PassportFields {
  title: string;
  author: string;
  genres: string[];
  goal: number;
  cover: string;
}

export interface EditBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  book: Book | null;
  onSave: (patch: BookPassportPatch) => Promise<void>;
  onDelete?: () => void;
  onUploadCover?: (file: File) => Promise<string | null>;
}

export function EditBookModal({
  isOpen,
  onClose,
  book,
  onSave,
  onDelete,
  onUploadCover,
}: EditBookModalProps) {
  const titleInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [genres, setGenres] = useState<string[]>([]);
  const [goal, setGoal] = useState<number>(0);
  const [cover, setCover] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Поля в том виде, в каком окно открылось: с ними сравниваем, есть ли что терять и что записывать.
  const initialRef = useRef<PassportFields | null>(null);

  const prevIsOpenRef = useRef(false);
  const lastBookIdRef = useRef<string | null>(null);

  useEffect(() => {
    const wasOpen = prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;

    if (!isOpen) {
      lastBookIdRef.current = null;
      return;
    }

    if (book && (!wasOpen || lastBookIdRef.current !== book.id)) {
      lastBookIdRef.current = book.id;
      const fields: PassportFields = {
        title: book.title || '',
        author: book.author || '',
        genres: book.genres ?? (book.genre ? [book.genre] : []),
        goal: book.goal || 0,
        cover: book.cover || '',
      };
      initialRef.current = fields;
      setTitle(fields.title);
      setAuthor(fields.author);
      setGenres(fields.genres);
      setGoal(fields.goal);
      setCover(fields.cover);
      setConfirmDiscard(false);
      setError(null);
      setSaving(false);
      setUploadingCover(false);
      setCoverError(null);
    }
  }, [isOpen, book]);

  // Esc, касание мимо окна и крестик легко задеть случайно; «Отмена» — осознанное решение, она не спрашивает.
  const requestClose = () => {
    if (saving) return;
    const changed = uploadingCover || JSON.stringify({ title, author, genres, goal, cover }) !== JSON.stringify(initialRef.current);
    if (changed) setConfirmDiscard(true);
    else onClose();
  };

  const handleCoverFileSelect = async (file: File) => {
    if (!onUploadCover) return;
    setUploadingCover(true);
    setCoverError(null);
    try {
      const url = await onUploadCover(file);
      if (url) {
        setCover(url);
      }
    } catch (err) {
      setCoverError(toUserMessage(err, 'Обложка не загрузилась. Попробуйте ещё раз или выберите другой файл.'));
    } finally {
      setUploadingCover(false);
    }
  };

  const handleSave = async () => {
    if (uploadingCover) return; // книга сохранилась бы с прежней обложкой, а новая пропала
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Пожалуйста, укажите название книги');
      titleInputRef.current?.focus();
      return;
    }

    const was = initialRef.current;
    const patch: BookPassportPatch = {
      ...(title !== was?.title && { title: trimmedTitle }),
      ...(author !== was?.author && { author: author.trim() || null }),
      ...(JSON.stringify(genres) !== JSON.stringify(was?.genres) && { genres }),
      ...(goal !== was?.goal && { goal }),
      ...(cover !== was?.cover && { cover }),
    };
    if (Object.keys(patch).length === 0) { onClose(); return; }

    setSaving(true);
    setError(null);

    try {
      await onSave(patch);
    } catch (e) {
      setError(toUserMessage(e, 'Не удалось сохранить изменения. Попробуйте ещё раз.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <Dialog
      open={isOpen && !!book}
      onClose={requestClose}
      labelledBy="edit-book-modal-title"
      width={580}
      initialFocusRef={titleInputRef}
      flush
      className="book-passport-modal"
    >
      {/* Header */}
      <div
        className="fork-modal-header"
        style={{
          padding: '20px 24px 16px',
          borderBottom: '1px solid var(--border-soft)',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 16,
          background: 'var(--surface)',
        }}
      >
        <div>
          <h2
            id="edit-book-modal-title"
            style={{
              font: '600 var(--fs-xl) var(--font-serif)',
              letterSpacing: '-0.01em',
              color: 'var(--ink)',
              margin: 0,
              lineHeight: 1.3,
            }}
          >
            Паспорт книги
          </h2>
          <p
            style={{
              font: '400 var(--fs-ui)/1.5 var(--font-ui)',
              color: 'var(--ink-3)',
              margin: '4px 0 0 0',
            }}
          >
            Редактирование параметров и метаданных произведения
          </p>
        </div>

        <button
          type="button"
          className="tb-btn"
          onClick={requestClose}
          disabled={saving}
          aria-label="Закрыть"
          style={{ width: 32, height: 32, flexShrink: 0 }}
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      {/* Body */}
      <div
        className="fork-modal-body dialog__body"
        style={{ padding: '20px 24px' }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {/* Название */}
          <div>
            <label
              htmlFor="edit-book-title"
              className="label"
            >
              Название произведения <span style={{ color: 'var(--accent)' }}>*</span>
            </label>
            <input
              id="edit-book-title"
              ref={titleInputRef}
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && title.trim()) void handleSave();
              }}
              maxLength={120}
              disabled={saving}
            />
          </div>

          {/* Автор */}
          <div>
            <label htmlFor="edit-book-author" className="label">
              Автор
            </label>
            <input
              id="edit-book-author"
              className="input"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="Из профиля"
              maxLength={120}
              disabled={saving}
            />
          </div>

          {/* Цель по словам */}
          <div>
            <label htmlFor="edit-book-goal" className="label">
              Цель по объёму книги (слов)
            </label>
            <input
              id="edit-book-goal"
              className="input"
              inputMode="numeric"
              autoComplete="off"
              value={goal || ''}
              placeholder="например 70000 (необязательно)"
              onChange={(e) => setGoal(parseBookGoal(e.target.value) ?? 0)}
              disabled={saving}
            />
            <div style={{ marginTop: 6, fontSize: 'var(--fs-meta)', color: 'var(--ink-3)', lineHeight: 1.5 }}>
              Рассказ 1–10 тыс. · Новелла 10–20 тыс. · Повесть 20–50 тыс. · Роман 50–120 тыс. · Эпос / сага 120–300 тыс. слов
            </div>
          </div>

          {/* Жанры */}
          <div>
            <GenrePicker value={genres} onChange={setGenres} />
          </div>

          {/* Обложка */}
          <div>
            <CoverPicker
              value={cover}
              onChange={(c) => { setCover(c); setCoverError(null); }}
              uploading={uploadingCover}
              error={coverError}
              onFileSelect={onUploadCover ? handleCoverFileSelect : undefined}
            />
          </div>
        </div>
      </div>

      {/* Footer */}
      <div
        className="fork-modal-footer"
        style={{
          padding: '16px 24px',
          borderTop: '1px solid var(--border-soft)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          background: 'var(--surface)',
        }}
      >
        {/* Над кнопками, а не вверху прокручиваемой части: после прокрутки сообщение оставалось за краем */}
        {error && <ErrorBanner message={error} style={{ width: '100%', order: -1 }} />}
        <div className="fork-modal-footer-danger">
          {onDelete && (
            <button
              type="button"
              className="btn btn--danger-ghost"
              onClick={onDelete}
              disabled={saving}
            >
              Удалить книгу
            </button>
          )}
        </div>

        <div className="fork-modal-footer-actions" style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            disabled={saving}
          >
            Отмена
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleSave}
            disabled={saving || uploadingCover || !title.trim()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            {(saving || uploadingCover) && <span className="btn-spinner" />}
            {uploadingCover ? 'Загружаем обложку…' : saving ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </div>
      </div>
    </Dialog>
    <ConfirmDialog
      open={isOpen && confirmDiscard}
      message={'Закрыть без сохранения?\nИзменения в паспорте книги пропадут.'}
      confirmLabel="Не сохранять"
      onConfirm={() => { setConfirmDiscard(false); onClose(); }}
      onCancel={() => setConfirmDiscard(false)}
    />
    </>
  );
}
