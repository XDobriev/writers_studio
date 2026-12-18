// Корзина удалённых глав (F-17, B-51): вернуть на прежнее место (или выбранное) либо удалить навсегда. Описание: docs/features/trash.md.
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from './Dialog';
import { describeLastEdit } from '../lib/continueWriting';
import {
  TrashError,
  hasRestorableAnchor,
  purgeDeletedChapter,
  restoreDeletedChapter,
  useDeletedChapters,
  type DeletedChapter,
} from '../lib/deletedChapters';
import { plural } from '../lib/i18n';
import { QUERY_KEYS } from '../lib/queries';
import { useOnlineStatus } from '../lib/useOnlineStatus';

type RowAction = { kind: 'confirm' | 'pick'; id: string };

const clampPos = (pos: number, count: number) => Math.max(0, Math.min(pos, count));

interface TrashDialogProps {
  bookId: string;
  open: boolean;
  onClose: () => void;
  /** «Удалить навсегда» — только владельцу книги. */
  canPurge: boolean;
  /** Текущие главы книги по порядку — чтобы понять, живы ли прежние соседи, и предложить место, если нет. */
  chapters: readonly { id: string; title: string }[] | undefined;
  /** Если загрузка списка глав упала — не зависать на «Загружаем…». */
  chaptersError?: boolean;
}

export function TrashDialog({ bookId, open, onClose, canPurge, chapters, chaptersError = false }: TrashDialogProps) {
  const queryClient = useQueryClient();
  const isOnline = useOnlineStatus();
  const { data: items, error: loadError } = useDeletedChapters(open ? bookId : undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef<string | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const sessionRef = useRef(0);
  const [rowAction, setRowAction] = useState<RowAction | null>(null);
  const [targetPos, setTargetPos] = useState(0);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');

  // Итог действия теряет смысл, только когда окно закрыли или открыли для другой книги, но не от мигнувшей сети.
  useEffect(() => {
    sessionRef.current += 1;
  }, [open, bookId]);

  useEffect(() => {
    if (open) {
      // Соседние главы мог удалить соавтор в другой вкладке: освежаем список глав при открытии корзины.
      if (isOnline) void queryClient.refetchQueries({ queryKey: QUERY_KEYS.chapters(bookId), type: 'active' });
      return;
    }
    setRowAction(null);
    setNotice('');
    setFailure('');
  }, [open, bookId, isOnline, queryClient]);

  const runAction = async (
    itemId: string,
    fn: () => Promise<void>,
    done: string,
    onError?: (e: unknown, isActive: () => boolean) => Promise<boolean> | boolean,
  ) => {
    if (busyRef.current !== null) return;
    const session = sessionRef.current;
    const isActive = () => openRef.current && sessionRef.current === session;
    busyRef.current = itemId;
    setBusy(itemId);
    setRowAction(null);
    setNotice('');
    setFailure('');
    try {
      await fn();
      if (isActive()) setNotice(done);
    } catch (e) {
      let err: unknown = e;
      if (onError) {
        try {
          if (await onError(e, isActive)) return;
        } catch (nextErr) {
          err = nextErr;
        }
      }
      if (isActive()) setFailure(err instanceof Error ? err.message : 'Не получилось. Попробуйте ещё раз.');
    } finally {
      busyRef.current = null;
      setBusy(null);
    }
  };

  const handleRestoreClick = (item: DeletedChapter) => {
    const list = chapters ?? [];
    if (!hasRestorableAnchor(item, list)) {
      setNotice('');
      setFailure('');
      setRowAction({ kind: 'pick', id: item.id });
      setTargetPos(list.length);
      return;
    }
    const done = list.length === 0
      ? `Глава «${item.title}» возвращена в книгу.`
      : `Глава «${item.title}» возвращена на прежнее место.`;
    void runAction(
      item.id,
      () => restoreDeletedChapter(queryClient, bookId, item.id, undefined, {
        requireAnchor: true,
        chapterId: item.chapterId,
      }),
      done,
      async (e, isActive) => {
        if (!(e instanceof TrashError) || e.code !== 'anchor_missing') return false;
        // Пока окно было открыто, соседние главы удалил другой участник: освежаем список и спрашиваем место.
        await queryClient.refetchQueries({ queryKey: QUERY_KEYS.chapters(bookId), type: 'active' });
        if (!isActive()) return true;
        const state = queryClient.getQueryState(QUERY_KEYS.chapters(bookId));
        if (state?.status === 'error') return false;
        const cached = queryClient.getQueryData<readonly { id: string; title: string }[]>(QUERY_KEYS.chapters(bookId));
        const fresh = cached ?? chapters ?? [];
        if (fresh.length === 0) {
          if (cached === undefined) return false;
          // Книга уже пуста — выбирать не из чего, возвращаем сразу на позицию 0.
          await restoreDeletedChapter(queryClient, bookId, item.id, 0, { chapterId: item.chapterId });
          if (isActive()) setNotice(`Глава «${item.title}» возвращена в книгу.`);
          return true;
        }
        setRowAction({ kind: 'pick', id: item.id });
        setTargetPos(fresh.length);
        return true;
      },
    );
  };

  const handleConfirmPosition = (item: DeletedChapter) => {
    const list = chapters ?? [];
    const pos = clampPos(targetPos, list.length);
    const done = list.length === 0
      ? `Глава «${item.title}» возвращена в книгу.`
      : pos === 0
        ? `Глава «${item.title}» возвращена в начало книги.`
        : pos >= list.length
          ? `Глава «${item.title}» возвращена в конец книги.`
          : `Глава «${item.title}» возвращена после «${list[pos - 1].title}».`;
    void runAction(
      item.id,
      () => restoreDeletedChapter(queryClient, bookId, item.id, pos, { chapterId: item.chapterId }),
      done,
    );
  };

  const clampedTargetPos = clampPos(targetPos, (chapters ?? []).length);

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
      ) : chaptersError && chapters === undefined ? (
        <p className="trash-error" role="alert">Не удалось загрузить список глав. Закройте окно и попробуйте ещё раз.</p>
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
              {rowAction?.kind === 'pick' && rowAction.id === item.id ? (
                <div className="trash-item__place">
                  <label htmlFor={`trash-pos-${item.id}`} className="label">
                    Прежних соседних глав уже нет · куда поставить
                  </label>
                  <div className="field-row">
                    <select
                      id={`trash-pos-${item.id}`}
                      className="input"
                      value={clampedTargetPos}
                      disabled={busy !== null}
                      onChange={(e) => setTargetPos(Number(e.target.value))}
                    >
                      <option value={0}>В начало книги</option>
                      {chapters.slice(0, -1).map((ch, idx) => (
                        <option key={ch.id} value={idx + 1}>После «{ch.title}»</option>
                      ))}
                      {chapters.length > 0 && <option value={chapters.length}>В конец книги</option>}
                    </select>
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={busy !== null}
                      onClick={() => handleConfirmPosition(item)}
                    >
                      {busy === item.id ? 'Возвращаем…' : 'Поставить'}
                    </button>
                    <button type="button" className="btn" disabled={busy !== null} onClick={() => setRowAction(null)}>
                      Отмена
                    </button>
                  </div>
                </div>
              ) : (
                <div className="trash-item__actions">
                  {rowAction?.kind === 'confirm' && rowAction.id === item.id ? (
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
                      <button type="button" className="btn" disabled={busy !== null} onClick={() => setRowAction(null)}>Отмена</button>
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
                          onClick={() => setRowAction({ kind: 'confirm', id: item.id })}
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
