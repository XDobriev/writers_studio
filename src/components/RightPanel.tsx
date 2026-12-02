import { useState, useEffect, useMemo, lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from './Icon';
import { ConfirmDialog } from './ConfirmDialog';
import type { Note, NoteKind } from '../lib/notes';
import { useNoteMutations } from '../lib/useNoteMutations';
import { useNotes, useChapterMembers, useCharacters } from '../lib/queries';
import { getCharacterColor } from '../lib/pov';
import { onTablistKeyDown } from '../lib/tablistKeys';
import { ROLE_LABELS, type Character } from '../lib/characters';

const VersionsPanel = lazy(() => import('./VersionsPanel').then(m => ({ default: m.VersionsPanel })));
import { useErrorState } from '../lib/useErrorState';
import { useAutoResize } from '../lib/useAutoResize';
import { ErrorBanner } from './ErrorBanner';

interface RightPanelProps {
  bookId?: string;
  chapterId?: string;
  chapterTitle?: string;
  userId?: string;
  currentContent?: string;
  isPro?: boolean;
  onRestoreContent?: (content: string) => void;
  onBeforeRestore?: () => void | Promise<void>;
  onRebase?: (chapterId: string, updatedAt: string, words?: number) => void;
  /** Alt+N из EditorHybrid — переключает панель на заметки и открывает форму */
  showNoteForm?: boolean;
  onNoteFormClose?: () => void;
  /** В демо нет реального аккаунта — createNote() бросает 'not authenticated'
   *  прямо в ErrorBanner. Вместо формы, обречённой на ошибку, уводим на регистрацию. */
  demo?: boolean;
  /** Внешний фокус персонажа из редактора по клику/Alt+клику на упоминание */
  focusedCharacterId?: string | null;
  /** Временная метка фокуса, чтобы повторный клик по тому же персонажу переоткрывал досье */
  focusedCharacterTs?: number;
  /** Открыта ли свободная сцена (черновик) */
  isDraft?: boolean;
  /** ID активного черновика */
  draftId?: string;
}

export function RightPanel({
  bookId,
  chapterId,
  chapterTitle,
  userId,
  currentContent,
  isPro,
  onRestoreContent,
  onBeforeRestore,
  onRebase,
  showNoteForm,
  onNoteFormClose,
  demo,
  focusedCharacterId,
  focusedCharacterTs,
  isDraft,
  draftId,
}: RightPanelProps) {
  const navigate = useNavigate();
  const labels: Record<string, string> = { idea: 'Идея', question: 'Вопрос', todo: 'TODO', important: 'Важно', custom: 'Прочее' };
  const KIND_COLORS: Record<string, string> = {
    idea: 'var(--note-idea)', question: 'var(--note-question)',
    todo: 'var(--note-todo)', important: 'var(--note-important)',
  };
  const KIND_COLORS_SOFT: Record<string, string> = {
    idea: 'var(--note-idea-soft)', question: 'var(--note-question-soft)',
    todo: 'var(--note-todo-soft)', important: 'var(--note-important-soft)',
  };
  const { error: noteError, setError: setNoteError, clearError: clearNoteError } = useErrorState();
  const { data: allNotes = [] } = useNotes(bookId);
  const { onAdd, onUpdate, onDelete: handleDelete, isSaving: saving } = useNoteMutations({ bookId, userId, setError: setNoteError });
  const { data: chapterMembers = [] } = useChapterMembers(chapterId);
  const { data: bookCharacters = [] } = useCharacters(bookId);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);

  useEffect(() => {
    setSelectedCharId(null);
  }, [chapterId]);

  useEffect(() => {
    if (!focusedCharacterId) return;
    setActiveTab('notes');
    setSelectedCharId(focusedCharacterId);
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLButtonElement>(`[data-member-id="${focusedCharacterId}"]`);
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, [focusedCharacterId, focusedCharacterTs]);

  const charById = useMemo(() => {
    const map = new Map<string, Character>();
    for (const c of bookCharacters) map.set(c.id, c);
    return map;
  }, [bookCharacters]);

  const selectedChar = useMemo(() => {
    if (!selectedCharId) return null;
    const fromBook = charById.get(selectedCharId);
    if (fromBook) return fromBook;
    const mem = chapterMembers.find((m) => m.character_id === selectedCharId);
    if (!mem) return null;
    return {
      id: mem.character_id,
      book_id: bookId ?? '',
      user_id: userId ?? '',
      name: mem.characters?.name || 'Без имени',
      role: 'protagonist' as const,
      position: mem.characters?.position ?? 0,
      avatar_url: mem.characters?.avatar_url ?? null,
      quote: '',
      personality: '',
      appearance: '',
      interior_life: '',
      exterior_life: '',
      gap: '',
      backstory: '',
      notes: '',
      age: null,
      aliases: [],
      created_at: '',
      updated_at: '',
    } as Character;
  }, [selectedCharId, charById, chapterMembers, bookId, userId]);

  const selectedSnippet = selectedChar
    ? selectedChar.quote || selectedChar.personality?.slice(0, 140) || selectedChar.appearance?.slice(0, 140) || ''
    : '';

  const isDraftScene = Boolean(isDraft || draftId);
  const notes = useMemo(() => {
    if (isDraftScene) return [];
    if (chapterId) return allNotes.filter((n) => n.chapter_id === chapterId);
    return allNotes.filter((n) => !n.chapter_id);
  }, [allNotes, chapterId, isDraftScene]);
  const [activeTab, setActiveTab] = useState<'notes' | 'versions'>('notes');
  const [showForm, setShowForm] = useState(false);
  const [formKind, setFormKind] = useState<NoteKind>('idea');
  const [formText, setFormText] = useState('');
  const [formCustomLabel, setFormCustomLabel] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editKind, setEditKind] = useState<NoteKind>('idea');
  const [editText, setEditText] = useState('');
  const [editCustomLabel, setEditCustomLabel] = useState('');
  const formTextRef = useAutoResize(formText);
  const editTextRef = useAutoResize(editText);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    if (!showNoteForm) return;
    setActiveTab('notes');
    setShowForm(true);
  }, [showNoteForm]);

  const handleAdd = async () => {
    const note = await onAdd(formKind, formText,
      formKind === 'custom' ? formCustomLabel || undefined : undefined,
      undefined, chapterId);
    if (!note) return;
    setFormText('');
    setFormCustomLabel('');
    setFormKind('idea');
    setShowForm(false);
    onNoteFormClose?.();
  };

  const requestDelete = (note: Note) => {
    setConfirmDelete({ id: note.id, text: note.text });
  };

  const startEdit = (n: Note) => {
    setEditingId(n.id);
    setEditKind(n.kind);
    setEditText(n.text);
    setEditCustomLabel(n.custom_label ?? '');
  };

  const handleUpdate = async () => {
    if (!editingId) return;
    const updated = await onUpdate(editingId, editKind, editText,
      editKind === 'custom' ? editCustomLabel || undefined : undefined);
    if (updated) setEditingId(null);
  };

  return (
    <aside className="rp">
      <div className="rp-head" role="tablist" onKeyDown={onTablistKeyDown} aria-label="Панели редактора">
        <button
          type="button"
          id="rp-tab-notes"
          role="tab"
          aria-selected={activeTab === 'notes'}
          aria-controls="rp-panel-notes"
          className={'rp-tab' + (activeTab === 'notes' ? ' rp-tab--on' : '')}
          onClick={() => setActiveTab('notes')}
        >
          Заметки
        </button>
        <button
          type="button"
          id="rp-tab-versions"
          role="tab"
          aria-selected={activeTab === 'versions'}
          aria-controls="rp-panel-versions"
          className={'rp-tab' + (activeTab === 'versions' ? ' rp-tab--on' : '')}
          onClick={() => setActiveTab('versions')}
        >
          Версии
        </button>
        <span style={{ flex: 1 }} />
        {activeTab === 'notes' && (
          <button className="tb-btn" onClick={() => (demo ? navigate('/login?tab=signup') : setShowForm((v) => !v))} title="Добавить заметку" aria-label="Добавить заметку">
            <Icon name="plus" size={14} />
          </button>
        )}
      </div>
      <div className="rp-body">
        {noteError && (
          <ErrorBanner message={noteError} onDismiss={clearNoteError} size="sm" style={{ margin: '8px 10px 0' }} />
        )}
        {activeTab === 'versions' && (
          <div id="rp-panel-versions" role="tabpanel" aria-labelledby="rp-tab-versions" tabIndex={0}>
            {chapterId && bookId && userId && (
              <Suspense fallback={<div style={{ padding: 24, color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' }}>Загрузка…</div>}>
              <VersionsPanel
                chapterId={chapterId}
                chapterTitle={chapterTitle}
                bookId={bookId}
                userId={userId}
                currentContent={currentContent ?? ''}
                isPro={isPro ?? false}
                onRestoreContent={onRestoreContent}
                onBeforeRestore={onBeforeRestore}
                onRebase={onRebase}
              />
              </Suspense>
            )}
            {!chapterId && (
              <div style={{ padding: '24px 14px', color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' }}>
                {isDraftScene ? 'История версий доступна только для глав книги' : 'Выберите главу'}
              </div>
            )}
          </div>
        )}
        {activeTab === 'notes' && (
          <div id="rp-panel-notes" className="rp-notes-panel" role="tabpanel" aria-labelledby="rp-tab-notes" tabIndex={0}>
          {chapterId && (chapterMembers.length > 0 || (selectedCharId && selectedChar)) && (
            <div className="rp-members">
              <div className="rp-members-head">Персонажи главы</div>
              <div role="list" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {chapterMembers.map((m) => {
                  const name = m.characters?.name || '?';
                  const initials = name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
                  const color = getCharacterColor(m.characters?.position ?? 0);
                  const isSelected = selectedCharId === m.character_id;
                  return (
                    <button
                      key={m.character_id}
                      type="button"
                      data-member-id={m.character_id}
                      aria-pressed={isSelected}
                      aria-expanded={isSelected}
                      aria-label={`${name}${m.is_pov ? ' (POV)' : ''}`}
                      className={'rp-member-btn' + (isSelected ? ' rp-member-btn--selected' : '')}
                      onClick={() => setSelectedCharId((prev) => (prev === m.character_id ? null : m.character_id))}
                    >
                      <div className="rp-member-av" style={{ background: color }}>
                        {m.characters?.avatar_url
                          ? <img src={m.characters.avatar_url} alt="" loading="lazy" decoding="async" className="rp-member-img" />
                          : initials}
                      </div>
                      <span className="rp-member-name">{name}</span>
                      {m.is_pov && <span className="rp-member-pov">POV</span>}
                    </button>
                  );
                })}
              </div>

              {selectedChar && (
                <div
                  className="rp-char-dossier"
                  role="region"
                  aria-label={`Досье персонажа: ${selectedChar.name}`}
                >
                  <div className="rp-char-dossier-head">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="rp-char-dossier-name">{selectedChar.name}</div>
                      <div className="rp-char-dossier-role">
                        {ROLE_LABELS[selectedChar.role] ?? selectedChar.role}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="rp-char-dossier-close"
                      onClick={() => setSelectedCharId(null)}
                      aria-label="Закрыть досье"
                      title="Закрыть"
                    >
                      ✕
                    </button>
                  </div>

                  {selectedSnippet && (
                    <div className="rp-char-dossier-snippet">
                      {selectedChar.quote ? `«${selectedSnippet.replace(/^[«"„]+|[»"“]+$/g, '')}»` : selectedSnippet}
                    </div>
                  )}

                  {bookId && (
                    <div className="rp-char-dossier-actions">
                      <button
                        type="button"
                        className="rp-char-dossier-link"
                        onClick={() => navigate(`/books/${bookId}/characters?char=${selectedChar.id}`)}
                      >
                        В картотеку →
                      </button>
                      <button
                        type="button"
                        className="rp-char-dossier-link"
                        onClick={() => {
                          const params = new URLSearchParams({ character: selectedChar.id, view: 'relationships', ...(chapterId ? { chapter: chapterId } : {}), from: 'editor' });
                          navigate(`/books/${bookId}/characters?${params}`);
                        }}
                      >
                        Связи персонажа →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          <>
            {showForm && (
              <div style={{ padding: '12px 14px 14px', borderBottom: '1px solid var(--border-soft)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 3, flexWrap: 'nowrap', alignItems: 'center' }}>
                  {(['idea', 'question', 'todo', 'important'] as NoteKind[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={formKind === k}
                      onClick={() => setFormKind(k)}
                      className="note-kind-chip"
                      style={{
                        fontSize: 'var(--fs-label)', padding: '2.5px 7px', flexShrink: 0,
                        border: `1px solid ${formKind === k ? KIND_COLORS[k] : 'var(--border)'}`,
                        ...(formKind === k ? { background: KIND_COLORS_SOFT[k] } : {}),
                        color: formKind === k ? KIND_COLORS[k] : 'var(--ink-3)',
                        transition: 'color 0.12s, border-color 0.12s, background 0.12s',
                      }}
                    >{labels[k]}</button>
                  ))}
                  <span style={{ width: 1, height: 12, background: 'var(--border)', flexShrink: 0, margin: '0 1px' }} />
                  <button
                    type="button"
                    aria-pressed={formKind === 'custom'}
                    onClick={() => setFormKind('custom')}
                    className="note-kind-chip"
                    style={{
                      fontSize: 'var(--fs-label)', padding: '2.5px 7px', flexShrink: 0,
                      border: `1px solid ${formKind === 'custom' ? 'var(--border-strong)' : 'var(--border)'}`,
                      ...(formKind === 'custom' ? { background: 'var(--surface-2)' } : {}),
                      color: formKind === 'custom' ? 'var(--ink)' : 'var(--ink-3)',
                      transition: 'color 0.12s, border-color 0.12s, background 0.12s',
                    }}
                  >{labels.custom}</button>
                </div>
                {formKind === 'custom' && (
                  <input
                    className="input"
                    aria-label="Название своего типа заметки"
                    placeholder="Название типа…"
                    value={formCustomLabel}
                    onChange={(e) => setFormCustomLabel(e.target.value)}
                    style={{ fontSize: 'var(--fs-sm)', padding: '5px 10px' }}
                    maxLength={32}
                  />
                )}
                <textarea
                  ref={formTextRef}
                  className="input input--textarea"
                  rows={3}
                  placeholder="Текст заметки…"
                  aria-label="Текст заметки"
                  value={formText}
                  onChange={(e) => setFormText(e.target.value)}
                  style={{ fontSize: 'var(--fs-sm)' }}
                  autoFocus
                />
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  <button
                    className="btn btn--ghost"
                    style={{ fontSize: 'var(--fs-sm)', padding: '4px 10px' }}
                    onClick={() => { setShowForm(false); setFormText(''); setFormCustomLabel(''); setFormKind('idea'); onNoteFormClose?.(); }}
                  >Отмена</button>
                  <button
                    className="btn btn--primary"
                    style={{ fontSize: 'var(--fs-sm)', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 5 }}
                    onClick={handleAdd}
                    disabled={saving || !formText.trim()}
                  >
                    {saving && <span className="btn-spinner" style={{ width: 10, height: 10 }} />}
                    {saving ? 'Сохраняем…' : 'Сохранить'}
                  </button>
                </div>
              </div>
            )}
            {notes.length === 0 && !showForm && (
              <div style={{ padding: '24px 14px', color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                {chapterId ? 'Заметок для этой главы нет' : isDraftScene ? 'Заметок для этого черновика нет' : 'Нет заметок'}
                <button className="btn btn--primary" style={{ fontSize: 'var(--fs-sm)', display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => (demo ? navigate('/login?tab=signup') : setShowForm(true))}>
                  <Icon name="plus" size={13} /> Добавить заметку
                </button>
              </div>
            )}
          </>
          {notes.map((n) => (
          <div key={n.id} className={'mn' + (n.kind !== 'idea' ? ' mn--' + n.kind : '')}>
            {editingId === n.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 3, flexWrap: 'nowrap', alignItems: 'center' }}>
                  {(['idea', 'question', 'todo', 'important'] as NoteKind[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setEditKind(k)}
                      className="note-kind-chip"
                      style={{
                        fontSize: 'var(--fs-label)', padding: '2.5px 7px', flexShrink: 0,
                        border: `1px solid ${editKind === k ? KIND_COLORS[k] : 'var(--border)'}`,
                        ...(editKind === k ? { background: KIND_COLORS_SOFT[k] } : {}),
                        color: editKind === k ? KIND_COLORS[k] : 'var(--ink-3)',
                        transition: 'color 0.12s, border-color 0.12s, background 0.12s',
                      }}
                    >{labels[k]}</button>
                  ))}
                  <span style={{ width: 1, height: 12, background: 'var(--border)', flexShrink: 0, margin: '0 1px' }} />
                  <button
                    type="button"
                    onClick={() => setEditKind('custom')}
                    className="note-kind-chip"
                    style={{
                      fontSize: 'var(--fs-label)', padding: '2.5px 7px', flexShrink: 0,
                      border: `1px solid ${editKind === 'custom' ? 'var(--border-strong)' : 'var(--border)'}`,
                      ...(editKind === 'custom' ? { background: 'var(--surface-2)' } : {}),
                      color: editKind === 'custom' ? 'var(--ink)' : 'var(--ink-3)',
                      transition: 'color 0.12s, border-color 0.12s, background 0.12s',
                    }}
                  >{labels.custom}</button>
                </div>
                {editKind === 'custom' && (
                  <input
                    className="input"
                    aria-label="Название своего типа заметки"
                    placeholder="Название типа…"
                    value={editCustomLabel}
                    onChange={(e) => setEditCustomLabel(e.target.value)}
                    style={{ fontSize: 'var(--fs-sm)', padding: '5px 10px' }}
                    maxLength={32}
                  />
                )}
                <textarea
                  ref={editTextRef}
                  aria-label="Текст заметки"
                  className="input input--textarea"
                  rows={3}
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  style={{ fontSize: 'var(--fs-sm)' }}
                  autoFocus
                />
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  <button
                    className="btn btn--ghost"
                    style={{ fontSize: 'var(--fs-sm)', padding: '4px 10px' }}
                    onClick={() => setEditingId(null)}
                  >Отмена</button>
                  <button
                    className="btn btn--primary"
                    style={{ fontSize: 'var(--fs-sm)', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 5 }}
                    onClick={handleUpdate}
                    disabled={saving || !editText.trim()}
                  >
                    {saving && <span className="btn-spinner" style={{ width: 10, height: 10 }} />}
                    {saving ? 'Сохраняем…' : 'Сохранить'}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="mn-head">
                  <span className="mn-label">{n.kind === 'custom' ? (n.custom_label || labels.custom) : labels[n.kind]}</span>
                  <span className="mn-time">{new Date(n.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</span>
                  <div className="mn-actions">
                    <button
                      className="tb-btn"
                      onClick={() => startEdit(n)}
                      title="Редактировать заметку"
                      aria-label="Редактировать заметку"
                      style={{ padding: '2px 4px', minWidth: 22 }}
                    ><Icon name="pencil" size={10} /></button>
                    <button
                      className="tb-btn"
                      onClick={() => requestDelete(n)}
                      title="Удалить заметку"
                      aria-label="Удалить заметку"
                      style={{ fontSize: 'var(--fs-ui)', lineHeight: 1, padding: '2px 5px', minWidth: 22 }}
                    >×</button>
                  </div>
                </div>
                <div className="mn-text">{n.text}</div>
              </>
            )}
          </div>
          ))}
          {notes.length > 0 && !showForm && !editingId && (
            <button className="btn rp-add-note" onClick={() => (demo ? navigate('/login?tab=signup') : setShowForm(true))}>
              <Icon name="plus" size={13} /> Добавить заметку
            </button>
          )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!confirmDelete}
        message={
          confirmDelete && confirmDelete.text.length > 200
            ? `Удалить заметку?\n\n«${confirmDelete.text.slice(0, 120)}…»\n\nЭто действие нельзя отменить.`
            : 'Удалить заметку?\nЭто действие нельзя отменить.'
        }
        onConfirm={() => {
          handleDelete(confirmDelete!.id);
          setConfirmDelete(null);
        }}
        onCancel={() => setConfirmDelete(null)}
      />
    </aside>
  );
}
