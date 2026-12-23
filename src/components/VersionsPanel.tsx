import { useRef, useState } from 'react';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useUserDisplay } from '../lib/useUserDisplay';
import { useVersionMutations } from '../lib/useVersionMutations';
import { type ChapterVersionMeta } from '../lib/versions';
import { useChapterVersions } from '../lib/queries';
import { VersionModal } from './VersionModal';
import { ConfirmDialog } from './ConfirmDialog';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from './ErrorBanner';
import { NOT_LOADED_OFFLINE } from '../lib/useOnlineStatus';
import type { RestoreHold } from '../lib/useChapterAutosave';

interface VersionsPanelProps {
  chapterId: string;
  chapterTitle?: string;
  bookId: string;
  userId: string;
  currentContent: string;
  /** Платный ли тариф книги (её владельца). */
  isPro: boolean;
  onRestoreContent?: (content: string) => void;
  onBeforeRestore?: () => Promise<RestoreHold | void>;
  onRebase?: (chapterId: string, updatedAt: string, words?: number) => void;
}

// Подпись снимка, который делается перед восстановлением версии.
const BEFORE_RESTORE_CHIP = 'перед откатом';

// Копии, которыми приложение само спасает текст (chapterSync, useChapterAutosave): за ними
// отсылают уведомления, поэтому они видны и восстанавливаются на любом тарифе.
const EMERGENCY_COPY = /^(Из другого окна|Несохранённый черновик) · /;

export function VersionsPanel({ chapterId, chapterTitle, bookId, userId, currentContent, isPro, onRestoreContent, onBeforeRestore, onRebase }: VersionsPanelProps) {
  const { error: versionError, setError: setVersionError, clearError: clearVersionError } = useErrorState();
  const { data: versions = [], isPending, isError, fetchStatus } = useChapterVersions(chapterId);
  const { createNamed, remove } = useVersionMutations(chapterId, userId);
  const { ownerPlan, isOwner } = useBookEntitlements(bookId);
  // Уже созданные именованные платный соавтор видит и в бесплатной книге; создавать новые
  // можно только по тарифу книги.
  const { isPro: ownPro } = useUserDisplay();
  const showNamed = isPro || ownPro;
  const [selected, setSelected] = useState<ChapterVersionMeta | null>(null);
  // После отката: путь к тексту, который стоял до него (снимок «перед откатом», B-56).
  const [justRestored, setJustRestored] = useState(false);
  const [keptForeign, setKeptForeign] = useState(false);
  // Удаляет версии только владелец книги (это проверяет и база): остальным кнопки нет.
  const onDelete = isOwner ? handleDelete : undefined;
  // Смена главы при открытой версии — закрыть её, иначе «Восстановить» ушло бы в чужую главу.
  const [selectedFor, setSelectedFor] = useState(chapterId);
  if (selectedFor !== chapterId) {
    setSelectedFor(chapterId);
    setSelected(null);
    setJustRestored(false);
  }
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [labelInput, setLabelInput] = useState('');
  const [showLabelForm, setShowLabelForm] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const named = versions.filter((v) => v.label !== null);
  const auto = versions.filter((v) => v.label === null);
  const grouped = groupByDay(auto);
  // Два снимка в одну минуту различаем секундой: иначе в списке стоят две одинаковые строки.
  const crowdedMinutes = minutesWithSeveral(auto);
  const beforeRestore = justRestored ? versions.find((v) => v.trigger === 'manual' && v.label === null) : undefined;
  const emergency = showNamed ? [] : named.filter((v) => EMERGENCY_COPY.test(v.label!));
  // Есть что-то над автоснимками — им нужен свой заголовок.
  const titleAuto = emergency.length > 0 || (showNamed && named.length > 0);
  // В чужой книге без доступа раздел с чипом «Pro» читался бы как предложение купить.
  const namedSection = !ownerPlan || isPro || (showNamed && named.length > 0);

  async function handleSaveLabel() {
    if (!labelInput.trim() || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await createNamed(currentContent, labelInput.trim());
      setLabelInput('');
      setShowLabelForm(false);
    } catch (e) {
      setVersionError(e instanceof Error ? e.message : 'Не удалось сохранить версию');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function handleDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    setDeletingId(id);
  }

  async function handleDeleteConfirm() {
    if (!deletingId) return;
    const id = deletingId;
    setDeletingId(null);
    try {
      await remove(id);
    } catch (e) {
      setVersionError(e instanceof Error ? e.message : 'Не удалось удалить версию');
    }
  }

  // isPending, а не isLoading: пока кэш читается с устройства, «копий нет» писать рано.
  if (chapterId && isPending && !isError) {
    return (
      <div style={{ padding: '24px 14px', color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' }}>
        {fetchStatus === 'paused' ? NOT_LOADED_OFFLINE : 'Загрузка…'}
      </div>
    );
  }

  return (
    <>
      {chapterTitle && (
        <div style={{
          padding: '8px 0 6px',
          font: '400 var(--fs-meta) var(--font-ui)',
          color: 'var(--ink-3)',
          borderBottom: '1px solid var(--border-soft)',
          marginBottom: 4,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {chapterTitle || 'Без названия'}
        </div>
      )}

      {versionError && (
        <ErrorBanner message={versionError} onDismiss={clearVersionError} size="sm" style={{ marginBottom: 8 }} />
      )}

      {justRestored && (
        <div role="status" style={{ padding: '8px 10px', marginBottom: 6, borderRadius: 'var(--r-2)', background: 'var(--bg-deep)', font: '400 var(--fs-sm)/1.45 var(--font-ui)', color: 'var(--ink-2)' }}>
          Текст восстановлен. Прежний вариант сохранён в этом списке: «{BEFORE_RESTORE_CHIP}».
          {keptForeign && ' Главу меняли и в другом месте: тот вариант сохранён копией «Из другого окна».'}
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button
              type="button"
              className="btn btn--ghost"
              style={{ fontSize: 'var(--fs-sm)' }}
              disabled={!beforeRestore}
              onClick={() => beforeRestore && setSelected(beforeRestore)}
            >
              Открыть предыдущий текст
            </button>
            <button type="button" className="btn btn--ghost" style={{ fontSize: 'var(--fs-sm)' }} onClick={() => setJustRestored(false)}>
              Скрыть
            </button>
          </div>
        </div>
      )}

      {emergency.length > 0 && (
        <>
          <SectionLabel>Аварийные копии</SectionLabel>
          {emergency.map((v) => (
            <VersionCard key={v.id} version={v} isPro={false} withSeconds={false} onOpen={setSelected} onDelete={onDelete} />
          ))}
        </>
      )}

      {namedSection && (
      <>
        <SectionLabel>Именованные версии</SectionLabel>
        {showNamed && named.length > 0 ? (
          named.map((v) => (
            <VersionCard key={v.id} version={v} isPro={showNamed} withSeconds={false} onOpen={setSelected} onDelete={onDelete} />
          ))
        ) : isPro ? (
          <div style={{ fontSize: 'var(--fs-meta)', color: 'var(--ink-4)', lineHeight: 1.5, paddingBottom: 2 }}>
            Нажмите «+ Сохранить текущую версию», чтобы создать именованную версию.
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'flex-end', paddingBottom: 2 }}>
            <span className="chip chip--accent chip--sm">Pro</span>
          </div>
        )}
      </>
      )}

      {Object.entries(grouped).map(([day, dayVersions]) => (
        <div key={day}>
          <SectionLabel>{titleAuto ? `Авто-снимки · ${day.toLowerCase()}` : day}</SectionLabel>
          {dayVersions.map((v) => (
            <VersionCard key={v.id} version={v} isPro={isPro} withSeconds={crowdedMinutes.has(minuteKey(v.created_at))} onOpen={setSelected} onDelete={onDelete} />
          ))}
        </div>
      ))}

      {versions.length === 0 && (
        <div style={{ padding: '24px 14px', color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' }}>
          {isError ? 'Не удалось загрузить копии' : 'Нет сохранённых копий'}
        </div>
      )}

      <div style={{ font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)', lineHeight: 1.6, marginTop: 8, textAlign: 'center' }}>
        {isPro ? 'Авто: каждые 30 мин · смена главы · закрытие · перед восстановлением' : 'Авто: каждые 2 ч · смена главы · закрытие · перед восстановлением'}
      </div>

      {!isPro && (!ownerPlan || ownerPlan === 'free') && (
        <div style={{
          background: 'color-mix(in oklch, var(--accent) 5%, var(--surface))',
          border: '1px solid color-mix(in oklch, var(--accent) 20%, var(--border-soft))',
          borderRadius: 'var(--r-2)',
          padding: '10px 12px', fontSize: 'var(--fs-meta)', color: 'var(--ink-3)', lineHeight: 1.55,
          marginTop: 8,
        }}>
          {ownerPlan ? 'Хранятся последние 10 копий: действует тариф владельца книги.' : (
            <>
              Хранятся последние 10 копий.<br />
              Именованные версии и 30 дней истории —{' '}
              <span style={{ color: 'var(--accent)', fontWeight: 500 }}>Pro</span>.
            </>
          )}
        </div>
      )}

      {isPro && !showLabelForm && (
        <div className="vc-save-fade">
          <button
            type="button"
            onClick={() => setShowLabelForm(true)}
            className="vc-save-btn"
            style={{
              width: '100%', height: 30,
              border: '1px dashed var(--border)', borderRadius: 'var(--r-2)',
              font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}
          >
            + Сохранить текущую версию
          </button>
        </div>
      )}

      {isPro && showLabelForm && (
        <div className="vc-save-fade" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <input
            className="input"
            style={{ fontSize: 'var(--fs-sm)', height: 32 }}
            placeholder="Название версии…"
            aria-label="Название версии"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSaveLabel();
              if (e.key === 'Escape') { setShowLabelForm(false); setLabelInput(''); }
            }}
            autoFocus
          />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button
              className="btn btn--ghost"
              style={{ fontSize: 'var(--fs-sm)' }}
              onClick={() => { setShowLabelForm(false); setLabelInput(''); }}
            >
              Отмена
            </button>
            <button
              className="btn btn--primary"
              style={{ fontSize: 'var(--fs-sm)', display: 'flex', alignItems: 'center', gap: 5 }}
              onClick={() => void handleSaveLabel()}
              disabled={saving || !labelInput.trim()}
            >
              {saving && <span className="btn-spinner" style={{ width: 10, height: 10 }} />}
              {saving ? 'Сохраняем…' : 'Сохранить'}
            </button>
          </div>
        </div>
      )}

      <VersionModal
        open={selected !== null}
        version={selected}
        chapterId={chapterId}
        bookId={bookId}
        userId={userId}
        currentContent={currentContent}
        onBeforeRestore={onBeforeRestore}
        onRebase={onRebase}
        onClose={() => setSelected(null)}
        onRestored={(restoredContent, kept) => { onRestoreContent?.(restoredContent); setSelected(null); setJustRestored(true); setKeptForeign(kept); }}
      />

      <ConfirmDialog
        open={deletingId !== null}
        message="Снимок будет удалён без возможности восстановления."
        onConfirm={() => void handleDeleteConfirm()}
        onCancel={() => setDeletingId(null)}
      />
    </>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      padding: '10px 0 4px',
      font: '500 var(--fs-label) var(--font-mono)',
      letterSpacing: '0.14em',
      textTransform: 'uppercase',
      color: 'var(--ink-4)',
    }}>
      {children}
    </div>
  );
}

function VersionCard({ version, isPro, withSeconds, onOpen, onDelete }: {
  version: ChapterVersionMeta;
  isPro: boolean;
  /** В этой минуте есть ещё снимок: время показываем с секундой. */
  withSeconds: boolean;
  onOpen: (v: ChapterVersionMeta) => void;
  onDelete?: (id: string, e: React.MouseEvent) => void;
}) {
  const isNamed = version.label !== null;
  const title = version.label ?? formatTime(version.created_at, withSeconds);
  const chip = isNamed ? null : triggerChip(version.trigger, isPro);
  // Читающему с экрана нужно то же, что видно глазами: причина и объём отличают снимки одной минуты.
  const accessibleName = isNamed
    ? `Открыть версию: ${title}`
    : `Открыть версию: ${title}, ${chip}, ${version.word_count ?? 0} сл.`;

  return (
    <div className={`version-card${isNamed ? ' version-card--named' : ''}`}>
      <button
        aria-label={accessibleName}
        onClick={() => onOpen(version)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(version); } }}
        style={{ flex: 1, background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', padding: 0, minWidth: 0 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{
            fontSize: 'var(--fs-sm)',
            color: isNamed ? 'var(--accent)' : 'var(--ink)',
            fontWeight: isNamed ? 500 : 400,
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1,
          }}>
            {title}
          </span>
          {chip && (
            <span style={{
              display: 'inline-flex', alignItems: 'center', flexShrink: 0,
              height: 16, padding: '0 6px', borderRadius: 'var(--r-full)',
              border: '1px solid var(--border)',
              font: '400 var(--fs-label) var(--font-mono)', color: 'var(--ink-4)',
              whiteSpace: 'nowrap',
            }}>
              {chip}
            </span>
          )}
        </div>
        <div style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-3)' }}>
          {version.word_count ?? 0} сл.{isNamed ? ` · ${formatDateShort(version.created_at)}` : ''}
        </div>
      </button>
      {isPro && onDelete && (
        <div className="vc-actions">
          <button
            title="Удалить"
            aria-label="Удалить версию"
            onClick={(e) => void onDelete(version.id, e)}
            style={{
              background: 'none', border: 'none', color: 'var(--ink-4)',
              cursor: 'pointer', fontSize: 'var(--fs-ui)', padding: '0 2px', lineHeight: 1, flexShrink: 0,
            }}
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}

function groupByDay(versions: ChapterVersionMeta[]): Record<string, ChapterVersionMeta[]> {
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const result: Record<string, ChapterVersionMeta[]> = {};
  for (const v of versions) {
    const d = new Date(v.created_at);
    let key: string;
    if (d.toDateString() === now.toDateString()) key = 'Сегодня';
    else if (d.toDateString() === yesterday.toDateString()) key = 'Вчера';
    else key = d.toLocaleDateString('ru', { day: 'numeric', month: 'long' });
    if (!result[key]) result[key] = [];
    result[key].push(v);
  }
  return result;
}

function formatTime(iso: string, withSeconds = false): string {
  return new Date(iso).toLocaleTimeString('ru', withSeconds
    ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
    : { hour: '2-digit', minute: '2-digit' });
}

// Минута снимка в том виде, в каком её видит автор (день и время до минуты).
function minuteKey(iso: string): string {
  const d = new Date(iso);
  return `${d.toDateString()} ${formatTime(iso)}`;
}

function minutesWithSeveral(versions: ChapterVersionMeta[]): Set<string> {
  const seen = new Set<string>();
  const several = new Set<string>();
  for (const v of versions) {
    const key = minuteKey(v.created_at);
    if (seen.has(key)) several.add(key);
    seen.add(key);
  }
  return several;
}

function formatDateShort(iso: string): string {
  return new Date(iso).toLocaleDateString('ru', { day: 'numeric', month: 'short' });
}

function triggerChip(t: string, isPro: boolean): string {
  const map: Record<string, string> = {
    beforeunload: 'при закрытии',
    chapter_switch: 'смена главы',
    timer: isPro ? 'каждые 30 мин' : 'каждые 2 ч',
    manual: BEFORE_RESTORE_CHIP,
  };
  return map[t] ?? 'авто';
}
