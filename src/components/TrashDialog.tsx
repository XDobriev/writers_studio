// Корзина удалённых глав (F-17, B-51): вернуть на прежнее место (или выбранное) либо удалить навсегда. Описание: docs/features/trash.md.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from './Dialog';
import { describeLastEdit } from '../lib/continueWriting';
import {
  hasRestorableAnchor,
  purgeDeletedChapter,
  restoreDeletedChapter,
  useDeletedChapters,
  type DeletedChapter,
} from '../lib/deletedChapters';
import { plural } from '../lib/i18n';
import { useOnlineStatus } from '../lib/useOnlineStatus';

interface TrashDialogProps {
  bookId: string;
  open: boolean;
  onClose: () => void;
  /** «Удалить навсегда» — только владельцу книги. */
  canPurge: boolean;
  /** Текущие главы книги по порядку — чтобы понять, живы ли прежние соседи, и предложить место, если нет. */
  chapters: readonly { id: string; title: string }[] | undefined;
}

export function TrashDialog({ bookId, open, onClose, canPurge, chapters }: TrashDialogProps) {
  const queryClient = useQueryClient();
  const isOnline = useOnlineStatus();
  const { data: items, error: loadError } = useDeletedChapters(open ? bookId : undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pickingFor, setPickingFor] = useState<string | null>(null);
  const [targetPos, setTargetPos] = useState(0);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');

  useEffect(() => {
    if (open) return;
    setConfirming(null);
    setPickingFor(null);
    setNotice('');
    setFailure('');
  }, [open]);

  const runAction = async (itemId: string, fn: () => Promise<void>, done: string) => {
    setBusy(itemId);
    setConfirming(null);
    setPickingFor(null);
    setNotice('');
    setFailure('');
    try {
      await fn();
      setNotice(done);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Не получилось. Попробуйте ещё раз.');
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreClick = (item: DeletedChapter) => {
    const list = chapters ?? [];
    if (!hasRestorableAnchor(item, list)) {
      setConfirming(null);
      setNotice('');
      setFailure('');
      setPickingFor(item.id);
      setTargetPos(list.length);
      return;
    }
    const done = list.length === 0
      ? `Глава «${item.title}» возвращена в книгу.`
      : `Глава «${item.title}» возвращена на прежнее место.`;
    void runAction(item.id, () => restoreDeletedChapter(queryClient, bookId, item.id), done);
  };

  const handleConfirmPosition = (item: DeletedChapter) => {
    const list = chapters ?? [];
    const pos = Math.max(0, Math.min(targetPos, list.length));
    const done = pos === 0
      ? `Глава «${item.title}» возвращена в начало книги.`
      : pos >= list.length
        ? `Глава «${item.title}» возвращена в конец книги.`
        : `Глава «${item.title}» возвращена после «${list[pos - 1].title}».`;
    void runAction(item.id, () => restoreDeletedChapter(queryClient, bookId, item.id, pos), done);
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
      ) : !items || chapters === undefined ? (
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
              {pickingFor === item.id ? (
                <div className="trash-item__place">
                  <label htmlFor={`trash-pos-${item.id}`} className="trash-item__ask">
                    Прежних соседних глав уже нет. Куда поставить?
                  </label>
                  <div className="trash-item__place-row">
                    <select
                      id={`trash-pos-${item.id}`}
                      className="input input--sm"
                      value={targetPos}
                      disabled={busy !== null}
                      onChange={(e) => setTargetPos(Number(e.target.value))}
                    >
                      <option value={0}>В начало книги</option>
                      {chapters.slice(0, -1).map((ch, idx) => (
                        <option key={ch.id} value={idx + 1}>После «{ch.title}»</option>
                      ))}
                      <option value={chapters.length}>В конец книги</option>
                    </select>
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={busy !== null}
                      onClick={() => handleConfirmPosition(item)}
                    >
                      {busy === item.id ? 'Возвращаем…' : 'Поставить'}
                    </button>
                    <button type="button" className="btn" disabled={busy !== null} onClick={() => setPickingFor(null)}>
                      Отмена
                    </button>
                  </div>
                </div>
              ) : (
                <div className="trash-item__actions">
                  {confirming === item.id ? (
                    <>
                      <span className="trash-item__ask">Без возможности вернуть?</span>
                      <button
                        type="button"
                        className="btn btn--danger-ghost"
                        disabled={busy !== null}
                        onClick={() => void runAction(item.id, () => purgeDeletedChapter(queryClient, bookId, item.id), `Глава «${item.title}» удалена навсегда.`)}
                      >
                        Да, удалить
                      </button>
                      <button type="button" className="btn" disabled={busy !== null} onClick={() => setConfirming(null)}>Отмена</button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy !== null}
                        aria-label={`Вернуть главу «${item.title}»`}
                        onClick={() => handleRestoreClick(item)}
                      >
                        {busy === item.id ? 'Возвращаем…' : 'Вернуть'}
                      </button>
                      {canPurge && (
                        <button
                          type="button"
                          className="btn btn--danger-ghost"
                          disabled={busy !== null}
                          aria-label={`Удалить навсегда главу «${item.title}»`}
                          onClick={() => { setPickingFor(null); setConfirming(item.id); }}
                        >
                          Удалить навсегда
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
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
