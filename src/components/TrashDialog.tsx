// Корзина удалённых глав (F-17): вернуть или удалить навсегда. Описание: docs/features/trash.md.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from './Dialog';
import { describeLastEdit } from '../lib/continueWriting';
import { purgeDeletedChapter, restoreDeletedChapter, useDeletedChapters, type DeletedChapter } from '../lib/deletedChapters';
import { plural } from '../lib/i18n';
import { useOnlineStatus } from '../lib/useOnlineStatus';

interface TrashDialogProps {
  bookId: string;
  open: boolean;
  onClose: () => void;
  /** «Удалить навсегда» — только владельцу книги. */
  canPurge: boolean;
}

export function TrashDialog({ bookId, open, onClose, canPurge }: TrashDialogProps) {
  const queryClient = useQueryClient();
  const isOnline = useOnlineStatus();
  const { data: items, error: loadError } = useDeletedChapters(open ? bookId : undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');

  useEffect(() => {
    if (open) return;
    setConfirming(null);
    setNotice('');
    setFailure('');
  }, [open]);

  const run = async (item: DeletedChapter, action: typeof restoreDeletedChapter, done: string) => {
    setBusy(item.id);
    setConfirming(null);
    setNotice('');
    setFailure('');
    try {
      await action(queryClient, bookId, item.id);
      setNotice(done);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Не получилось. Попробуйте ещё раз.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} labelledBy="trash-title" describedBy="trash-desc" width={480}>
      <div>
        <h2 id="trash-title" className="dialog__title">Корзина</h2>
        <p id="trash-desc" className="dialog__desc">Удалённые главы хранятся 30 дней.</p>
      </div>

      {!isOnline ? (
        <p className="dialog__desc">Корзина доступна при подключении к сети.</p>
      ) : loadError && !items ? (
        <p className="trash-error" role="alert">{loadError.message}</p>
      ) : !items ? (
        <p className="dialog__desc">Загружаем…</p>
      ) : items.length === 0 ? (
        <p className="dialog__desc">Корзина пуста.</p>
      ) : (
        <ul className="trash-list">
          {items.map((item) => (
            <li key={item.id} className="trash-item">
              <div className="trash-item__text">
                <div className="trash-item__title">{item.title}</div>
                <div className="trash-item__meta">
                  {item.words.toLocaleString('ru-RU')} {plural(item.words, 'слово', 'слова', 'слов')} · удалена {describeLastEdit(item.deletedAt)}
                </div>
              </div>
              <div className="trash-item__actions">
                {confirming === item.id ? (
                  <>
                    <span className="trash-item__ask">Без возможности вернуть?</span>
                    <button type="button" className="btn btn--danger-ghost" onClick={() => void run(item, purgeDeletedChapter, `Глава «${item.title}» удалена навсегда.`)}>Да, удалить</button>
                    <button type="button" className="btn" onClick={() => setConfirming(null)}>Отмена</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn" disabled={busy !== null} aria-label={`Вернуть главу «${item.title}»`} onClick={() => void run(item, restoreDeletedChapter, `Глава «${item.title}» возвращена в конец книги.`)}>
                      {busy === item.id ? 'Возвращаем…' : 'Вернуть'}
                    </button>
                    {canPurge && (
                      <button type="button" className="btn btn--danger-ghost" disabled={busy !== null} aria-label={`Удалить навсегда главу «${item.title}»`} onClick={() => setConfirming(item.id)}>
                        Удалить навсегда
                      </button>
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {notice && <p className="dialog__desc" role="status">{notice}</p>}
      {failure && <p className="trash-error" role="alert">{failure}</p>}

      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>Закрыть</button>
      </div>
    </Dialog>
  );
}
