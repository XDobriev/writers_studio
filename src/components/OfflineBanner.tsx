import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useMatch } from 'react-router-dom';
import { FOREIGN_TEXT_EVENT } from '../lib/foreignText';
import { isSentByOpenEditor } from '../lib/offlineSync';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import {
  OFFLINE_OUTBOX_EVENT,
  isOfflineStoragePersistent,
  listOutboxItems,
  outboxPlainText,
  useOfflinePendingCount,
  useOfflineStorageLost,
} from '../lib/offlineStore';
import { articlesMutations, charactersMutations, timelineMutations } from '../lib/offlineAdapters';
import { trackPlanLimit, usePlanLimitRejections, useSendingCount, type RejectedCreate } from '../lib/planLimitRejections';
import { QUERY_KEYS, useBook } from '../lib/queries';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { UpgradePrompt } from './UpgradePrompt';
import { plural } from '../lib/i18n';

const PILL = {
  position: 'fixed',
  bottom: 'calc(40px + env(safe-area-inset-bottom, 0px) + var(--cookie-banner-space, 0px))',
  left: '50%',
  transform: 'translateX(-50%)',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 10,
  width: 'max-content',
  maxWidth: 'calc(100vw - 24px)',
  boxSizing: 'border-box',
  padding: '7px 14px',
  borderRadius: 'var(--r-4)',
} as const;

// Здесь пишут: плашка статуса легла бы на текст, а сохранение и офлайн эти страницы показывают сами.
const WRITING_PAGES = new Set(['editor']);

type LimitDialog = 'delete' | 'upgrade';

const nameOf = (item: RejectedCreate) =>
  item.kind === 'character_create' ? item.payload.name || 'Без имени' : item.payload.title || 'Без названия';

const LIMITED = {
  character_create: {
    what: (name: string) => `Персонаж «${name}» не отправлен`,
    where: 'в картотеке', feature: 'characters', mutations: charactersMutations, key: QUERY_KEYS.characters,
  },
  timeline_create: {
    what: (name: string) => `Событие «${name}» не отправлено`,
    where: 'в хронологии', feature: 'timeline', mutations: timelineMutations, key: QUERY_KEYS.timelineEvents,
  },
  article_create: {
    what: (name: string) => `Статья «${name}» не отправлена`,
    where: 'в энциклопедии', feature: 'encyclopedia', mutations: articlesMutations, key: QUERY_KEYS.articles,
  },
} as const;

function PlanLimitNotice({ item, more, onOpen, onHide }: {
  item: RejectedCreate;
  more: number;
  onOpen: (dialog: LimitDialog) => void;
  onHide: () => void;
}) {
  // Пока книга не загружена, неизвестно, своя ли она: соавтору покупку не предлагаем.
  const { data: book } = useBook(item.bookId);
  const what = LIMITED[item.kind].what(nameOf(item));

  return (
    <div
      role="status"
      aria-live="polite"
      // Имя из рукописи не пишется Вебвизором. Слой задан в CSS: под открытым диалогом плашка уходит вниз.
      className="plan-limit-notice ym-hide-content"
      style={{
        ...PILL,
        flexWrap: 'wrap',
        justifyContent: 'center',
        background: 'var(--bg-deep)',
        border: '1px solid var(--warn)',
        color: 'var(--ink)',
        boxShadow: 'var(--shadow-pop)',
        font: '500 var(--fs-sm)/1.35 var(--font-ui)',
      }}
    >
      <span>{what}: лимит бесплатного тарифа{more > 0 ? ` · и ещё ${more}` : ''}</span>
      <button type="button" className="btn btn--ghost" disabled={!book} onClick={() => onOpen('upgrade')}>Расширить лимит</button>
      <button type="button" className="btn btn--danger-ghost" onClick={() => onOpen('delete')}>Удалить</button>
      <button type="button" className="btn btn--ghost" aria-label="Скрыть уведомление" onClick={onHide}>×</button>
    </div>
  );
}

function ForeignTextNotice({ bookId, onHide }: { bookId: string; onHide: () => void }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="plan-limit-notice"
      style={{
        ...PILL,
        flexWrap: 'wrap',
        justifyContent: 'center',
        background: 'var(--bg-deep)',
        border: '1px solid var(--warn)',
        color: 'var(--ink)',
        boxShadow: 'var(--shadow-pop)',
        font: '500 var(--fs-sm)/1.35 var(--font-ui)',
      }}
    >
      <span>Этот текст изменили в другом окне. Тот вариант сохранён в «Заметках».</span>
      <Link className="btn btn--ghost" style={{ textDecoration: 'none' }} to={`/books/${bookId}/notes`} onClick={onHide}>
        Открыть заметки
      </Link>
      <button type="button" className="btn btn--ghost" aria-label="Скрыть уведомление" onClick={onHide}>×</button>
    </div>
  );
}

// Живут отдельно от плашки: окно оплаты не должно пропадать, когда плашка меняется или исчезает.
function PlanLimitDialogs({ item, dialog, onClose }: { item: RejectedCreate; dialog: LimitDialog | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { ownerPlan } = useBookEntitlements(item.bookId);
  const { where, feature, mutations, key } = LIMITED[item.kind];
  const [gone, setGone] = useState(false);

  const remove = async () => {
    // Другая вкладка могла уже отправить запись: тогда удалять нечего, тем более на сервере.
    const queued = (await listOutboxItems(item.bookId)).some((q) => q.id === item.id && q.kind === item.kind);
    if (queued) {
      await mutations.remove({ queryClient, bookId: item.bookId }, item.entityId);
    } else {
      trackPlanLimit(item);
      window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT));
      void queryClient.invalidateQueries({ queryKey: key(item.bookId) });
      setGone(true);
    }
    onClose();
  };

  return (
    <>
      <div className="ym-hide-content">
        <ConfirmDialog
          open={dialog === 'delete'}
          message={`Удалить «${nameOf(item)}»? Запись есть только на этом устройстве, вернуть её будет нельзя.`}
          onConfirm={remove}
          onCancel={onClose}
        />
        <Dialog open={gone} onClose={() => setGone(false)} layer="top" label="Записи нет в очереди" width={360}>
          <p className="dialog__message">
            Записи «{nameOf(item)}» уже нет в очереди: её отправила или удалила другая вкладка.
            Если она есть {where}, удалите её там.
          </p>
          <div className="dialog__actions">
            <button type="button" className="btn btn--ghost" onClick={() => setGone(false)}>Понятно</button>
          </div>
        </Dialog>
      </div>
      <UpgradePrompt
        open={dialog === 'upgrade'}
        feature={feature}
        ownerPlan={ownerPlan}
        onClose={onClose}
      />
    </>
  );
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  const pendingCount = useOfflinePendingCount();
  const rejected = usePlanLimitRejections();
  const sendingCount = useSendingCount(undefined, isSentByOpenEditor);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState<RejectedCreate | null>(null);
  const [dialog, setDialog] = useState<LimitDialog | null>(null);

  // Отклонённое сервером не «синхронизируется»: вместо вечного статуса — причина и выход.
  const visible = isOnline ? rejected.filter((it) => !hidden.has(it.id)) : [];
  const stuck = visible[0];

  // Чужой вариант текста только что ушёл копией в «Заметки» (foreignText.ts).
  const queryClient = useQueryClient();
  const [keptBookId, setKeptBookId] = useState<string | null>(null);
  useEffect(() => {
    const onKept = (e: Event) => {
      const { bookId } = (e as CustomEvent<{ bookId: string }>).detail;
      setKeptBookId(bookId);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.notes(bookId) });
    };
    window.addEventListener(FOREIGN_TEXT_EVENT, onKept);
    return () => window.removeEventListener(FOREIGN_TEXT_EVENT, onKept);
  }, [queryClient]);

  // Заметки, персонажи, события и статьи ждут сети только в очереди: без хранилища закрытие вкладки
  // их теряет (L-32). Главы и сцены в открытом редакторе спрашивает ещё и автосохранение.
  useEffect(() => {
    if (pendingCount === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isOfflineStoragePersistent()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [pendingCount]);

  return (
    <>
      {keptBookId ? (
        <ForeignTextNotice bookId={keptBookId} onHide={() => setKeptBookId(null)} />
      ) : stuck ? (
        <PlanLimitNotice
          item={stuck}
          more={visible.length - 1}
          onOpen={(next) => { setTarget(stuck); setDialog(next); }}
          onHide={() => setHidden((prev) => new Set(prev).add(stuck.id))}
        />
      ) : (
        <StatusPill isOnline={isOnline} pendingCount={pendingCount} sendingCount={sendingCount} />
      )}
      {target && <PlanLimitDialogs item={target} dialog={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

function StatusPill({ isOnline, pendingCount, sendingCount }: { isOnline: boolean; pendingCount: number; sendingCount: number }) {
  const [dismissed, setDismissed] = useState(false);
  const [copy, setCopy] = useState<'copied' | 'failed' | null>(null);
  const storageLost = useOfflineStorageLost();
  const writing = WRITING_PAGES.has(useMatch('/books/:id/:section')?.params.section ?? '');
  // Показываем баннер заново при смене режима (онлайн ↔ офлайн) или появлении очереди синка,
  // а также когда хранилище перестало писать.
  useEffect(() => {
    setDismissed(false);
    setCopy(null);
  }, [isOnline, storageLost]);
  // Набрали ещё что-то: «Скопировано» уже не про весь текст.
  useEffect(() => { setCopy(null); }, [pendingCount]);

  if (isOnline && sendingCount === 0) return null;
  if (dismissed && !isOnline) return null;

  const isSyncing = isOnline;
  const tabOnly = !isSyncing && storageLost;
  // Без локального хранилища плашка остаётся и над текстом: это единственный способ его забрать.
  if (writing && !tabOnly) return null;
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(outboxPlainText(await listOutboxItems()));
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };
  const text = isSyncing
    ? `Синхронизация офлайн-правок (${sendingCount})…`
    : tabOnly
      ? `Офлайн-режим · Изменения пока только в этой вкладке${copy === 'failed' ? '. Не удалось скопировать — выделите текст вручную' : ''}`
    : pendingCount > 0
      ? `Офлайн-режим · на устройстве (${pendingCount} ${plural(pendingCount, 'правка ждёт', 'правки ждут', 'правок ждут')} сети)`
      : 'Офлайн-режим · изменения сохраняются на устройстве';

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        ...PILL,
        zIndex: 'calc(var(--z-system) + 6)',
        background: isSyncing ? 'var(--accent-2)' : 'var(--bg-deep)',
        border: isSyncing ? '1px solid transparent' : '1px solid var(--warn)',
        color: isSyncing ? 'var(--bg-deep)' : 'var(--ink)',
        boxShadow: 'var(--shadow-pop)',
        font: '500 var(--fs-sm)/1.35 var(--font-ui)',
        letterSpacing: '-0.01em',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 7,
          height: 7,
          borderRadius: '50%',
          flexShrink: 0,
          background: isSyncing ? 'var(--bg-deep)' : 'var(--warn)',
        }}
      />
      <span>{text}</span>
      {tabOnly && pendingCount > 0 && (
        <button type="button" className="btn btn--ghost" style={{ flexShrink: 0 }} onClick={() => { void copyText(); }}>
          {copy === 'copied' ? 'Скопировано' : 'Скопировать текст'}
        </button>
      )}
      {!isSyncing && (
        <button
          type="button"
          aria-label="Скрыть уведомление об офлайн-режиме"
          onClick={() => setDismissed(true)}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--ink-3)',
            cursor: 'pointer',
            padding: '0 2px',
            fontSize: 'var(--fs-lg)',
            lineHeight: 1,
            flexShrink: 0,
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}
