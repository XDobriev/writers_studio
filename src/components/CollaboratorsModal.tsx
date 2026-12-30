import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog } from './Dialog';
import { ConfirmDialog } from './ConfirmDialog';
import { ErrorBanner } from './ErrorBanner';
import { Icon } from './Icon';
import { QUERY_KEYS, useBook, useBookCollaborators } from '../lib/queries';
import {
  ROLE_LABELS, collaboratorLabel, inviteCollaborator, removeCollaborator, revokeInvitation,
  type CollaboratorEntry,
} from '../lib/collaborators';
import { toUserMessage } from '../lib/errors';
import { useFocusAfterDelete } from '../lib/useModalFocus';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

const entryId = (e: CollaboratorEntry) => (e.kind === 'member' ? e.userId : e.id) ?? '';

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

interface Props {
  open: boolean;
  onClose: () => void;
  bookId: string;
}

/** Соавторы книги (только для владельца): приглашение редактора по почте или ссылке, список, удаление. */
export function CollaboratorsModal({ open, onClose, bookId }: Props) {
  const queryClient = useQueryClient();
  const emailRef = useRef<HTMLInputElement>(null);
  const { data: entries, error: listError } = useBookCollaborators(bookId, open);
  // Ссылку для чтения сервер заменяет сам, когда владелец убирает соавтора.
  const book = useBook(open ? bookId : undefined);
  const hasShareLink = Boolean(book.data?.share_token);
  // «Видна только вам» — обещание: даём его, только когда сервер ответил после открытия окна (B-76).
  const noShareLink = book.isSuccess && book.isFetchedAfterMount && !hasShareLink;
  // Ссылку могли создать на другом устройстве: кэшу книги для предупреждения не верим.
  useEffect(() => {
    if (open) void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(bookId) });
  }, [open, bookId, queryClient]);
  const [linkRotated, setLinkRotated] = useState(false);

  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<CollaboratorEntry | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.bookCollaborators(bookId) });

  const invite = async (withEmail: boolean) => {
    const address = email.trim();
    if (withEmail && !EMAIL_RE.test(address)) {
      setError('Введите адрес почты соавтора.');
      emailRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setLink(null);
    setCopied(false);
    try {
      const res = await inviteCollaborator({ bookId, role: 'editor', email: withEmail ? address : null });
      setLink(res.link);
      if (withEmail) {
        setNotice(res.emailed
          ? `Письмо отправлено на ${address}. Ссылка действует 7 дней.`
          : 'Письмо не отправилось. Передайте ссылку сами: она действует 7 дней.');
        if (res.emailed) setEmail('');
      } else {
        setNotice('Ссылка действует 7 дней. Её увидите только вы, поэтому скопируйте сейчас.');
      }
      void refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось создать приглашение.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setError('Не удалось скопировать. Выделите ссылку и скопируйте вручную.');
    }
  };

  const members = (entries ?? []).filter((e) => e.kind === 'member');
  const pending = (entries ?? []).filter((e) => e.kind === 'invitation');
  const rows = useMemo(() => entries?.map((e) => ({ id: entryId(e) })), [entries]);
  const focusAfterDelete = useFocusAfterDelete(rows, emailRef);

  const confirmRemove = async () => {
    if (!removing) return;
    focusAfterDelete(entryId(removing), [...members, ...pending].map((e) => ({ id: entryId(e) })));
    try {
      if (removing.kind === 'member' && removing.userId) {
        await removeCollaborator(bookId, removing.userId);
        if (hasShareLink) {
          setLinkRotated(true);
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.book(bookId) });
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.booksAll() });
        }
      } else if (removing.id) await revokeInvitation(removing.id);
      await refresh();
      setRemoving(null);
    } catch (e) {
      setRemoving(null);
      setError(toUserMessage(e));
    }
  };

  return (
    <>
      <Dialog open={open} onClose={onClose} labelledBy="collab-title" describedBy="collab-desc" width={500} initialFocusRef={emailRef}>
        <div>
          <h2 id="collab-title" className="dialog__title">Соавторы</h2>
          <p id="collab-desc" className="dialog__desc">
            Редактор пишет и правит главы, героев, хронологию, карту и заметки. Паспорт книги, обложку,
            публичную ссылку и список соавторов меняете только вы.
            <span style={{ display: 'block', marginTop: 8 }}>
              Не правьте одну главу одновременно: тексты не объединяются. В главе останется вариант того,
              кто сохранил позже, второй попадёт в «Версии».
            </span>
          </p>
        </div>

        <form
          noValidate
          onSubmit={(e) => { e.preventDefault(); void invite(true); }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <label htmlFor="collab-email" className="label">Почта соавтора</label>
          <div className="field-row">
            <input
              id="collab-email"
              ref={emailRef}
              className="input"
              type="email"
              autoComplete="off"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy && <span className="btn-spinner" />}
              Пригласить
            </button>
          </div>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void invite(false)}
            disabled={busy}
            style={{ alignSelf: 'flex-start' }}
          >
            <Icon name="link" size={14} /> Получить ссылку без письма
          </button>
        </form>

        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
        {listError && <ErrorBanner message={toUserMessage(listError)} />}

        {linkRotated && (
          <p role="status" style={{ margin: 0, font: '400 var(--fs-sm)/1.5 var(--font-ui)', color: 'var(--ink-3)' }}>
            Ссылка для чтения заменена. Новую скопируйте в боковой панели книги.
          </p>
        )}

        {(notice || link) && (
          <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {notice && <p style={{ margin: 0, font: '400 var(--fs-sm)/1.5 var(--font-ui)', color: 'var(--ink-3)' }}>{notice}</p>}
            {link && (
              <div className="field-row">
                <input
                  className="input"
                  readOnly
                  value={link}
                  aria-label="Ссылка-приглашение"
                  onFocus={(e) => e.currentTarget.select()}
                  style={{ font: '400 var(--fs-sm) var(--font-mono)' }}
                />
                <button type="button" className="btn" onClick={() => void copy()}>
                  {copied ? 'Скопировано' : 'Копировать'}
                </button>
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="label" style={{ margin: 0 }}>Участники</div>
          {entries === undefined && !listError && <p className="dialog__desc">Загрузка…</p>}
          {entries && members.length === 0 && pending.length === 0 && (
            <p className="dialog__desc">Пока никого.{noShareLink && ' Книга видна только вам.'}</p>
          )}
          {hasShareLink && (
            <p className="dialog__desc">
              Книгу может прочитать любой, у кого есть ссылка для чтения. Отозвать её можно в боковой панели книги.
            </p>
          )}
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {members.map((m) => (
              <Row
                key={m.userId}
                focusId={entryId(m)}
                title={collaboratorLabel(m.email)}
                meta={`${ROLE_LABELS[m.role]} · с ${fmtDate(m.createdAt)}`}
                actionLabel="Убрать"
                onAction={() => setRemoving(m)}
              />
            ))}
            {pending.map((p) => (
              <Row
                key={p.id}
                focusId={entryId(p)}
                title={p.email ?? 'По ссылке'}
                meta={`${ROLE_LABELS[p.role]} · ждёт принятия${p.expiresAt ? ` до ${fmtDate(p.expiresAt)}` : ''}`}
                actionLabel="Отозвать"
                onAction={() => setRemoving(p)}
              />
            ))}
          </ul>
        </div>

        <div className="dialog__actions">
          <button className="btn btn--ghost" onClick={onClose}>Закрыть</button>
        </div>
      </Dialog>

      <ConfirmDialog
        open={!!removing}
        message={removing?.kind === 'member'
          ? `Убрать ${removing.email && !removing.email.endsWith('.local') ? removing.email : 'соавтора'} из книги? Написанное им останется в книге, доступ он потеряет.${hasShareLink ? ' Ссылка для чтения заменится: прежняя перестанет открываться.' : ''}`
          : 'Отозвать приглашение? Ссылка перестанет работать.'}
        confirmLabel={removing?.kind === 'member' ? 'Убрать' : 'Отозвать'}
        onConfirm={confirmRemove}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}

function Row({ focusId, title, meta, actionLabel, onAction }: { focusId: string; title: string; meta: string; actionLabel: string; onAction: () => void }) {
  return (
    <li style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderBottom: '1px solid var(--border-soft)' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ font: '500 var(--fs-ui) var(--font-ui)', color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</div>
        <div style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)' }}>{meta}</div>
      </div>
      <button type="button" className="btn btn--ghost" data-focus-id={focusId} onClick={onAction}>{actionLabel}</button>
    </li>
  );
}
