import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import {
  initialsFromName,
  ROLE_LABELS,
  uploadCharacterAvatar,
  deleteCharacterAvatar,
  type Character,
  type CharacterPatch,
  type CharacterRole,
} from '../lib/characters';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { NameSuggestionList } from './NameSuggestionList';
import { useOfflineNow } from '../lib/useMutationEnv';
import { OldNameNotice } from './OldNameNotice';
import { hasAlias } from '../lib/characterNames';
import { cleanAge } from '../lib/characterSheet';
import { useTypedValue } from '../lib/useTypedValue';
import { returnToText } from '../lib/useModalFocus';

const AVATAR_MAX_FILE_BYTES = 2 * 1024 * 1024;

const AGE_STYLE = {
  display: 'inline-flex', alignItems: 'center', gap: 10, marginLeft: 8,
  font: '400 var(--fs-md) var(--font-ui)', color: 'var(--ink-2)',
} as const;

export function CharacterHeroBlock({ character, bookId, onChange, onError, isMobile = false, readOnly = false }: {
  character: Character;
  bookId: string;
  onChange: (patch: CharacterPatch) => void;
  onError: (msg: string) => void;
  isMobile?: boolean;
  readOnly?: boolean;
}) {
  const offlineNow = useOfflineNow();
  const age = useTypedValue(character.id, String(character.age ?? ''), (digits) => onChange({ age: digits ? Number(digits) : null }));
  const [name, setName] = useState(character.name);
  const [quote, setQuote] = useState(character.quote);
  const [aliases, setAliases] = useState<string[]>(character.aliases ?? []);
  const [aliasInput, setAliasInput] = useState('');
  // Счётчик нажатий «найти в тексте» для текущего персонажа.
  const [search, setSearch] = useState({ id: character.id, count: 0 });
  const searchSignal = search.id === character.id ? search.count : 0;
  const [editingQuote, setEditingQuote] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarDeleting, setAvatarDeleting] = useState(false);
  const [askAvatarDelete, setAskAvatarDelete] = useState(false);
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);
  const avatarBusy = avatarUploading || avatarDeleting;
  const nameRef = useRef<HTMLTextAreaElement>(null);
  const quoteRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previousAliasPropsRef = useRef({ id: character.id, aliases: character.aliases ?? [] });

  // Нового героя могли создать из открытой карточки: блок уже стоит, autoFocus не сработает.
  const shownIdRef = useRef(character.id);
  useEffect(() => {
    if (shownIdRef.current === character.id) return;
    shownIdRef.current = character.id;
    if (!readOnly && !character.name) nameRef.current?.focus();
  }, [character.id, character.name, readOnly]);

  const autoResize = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  };

  useEffect(() => { setName(character.name); }, [character.id, character.name]);
  useEffect(() => {
    if (nameRef.current) autoResize(nameRef.current);
  }, [name, character.id, isMobile]);
  useEffect(() => {
    const el = nameRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let lastWidth = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      autoResize(el);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { setQuote(character.quote); }, [character.id, character.quote]);
  useEffect(() => {
    const previous = previousAliasPropsRef.current;
    const incoming = character.aliases ?? [];
    const switched = previous.id !== character.id;
    // Повтор прежнего списка от сервера не должен вытеснять локальную правку.
    const listChanged = incoming.length !== previous.aliases.length
      || incoming.some((alias, i) => alias !== previous.aliases[i]);
    if (switched || listChanged) setAliases(incoming);
    if (switched) setAliasInput('');
    previousAliasPropsRef.current = { id: character.id, aliases: incoming };
  }, [character.id, character.aliases]);
  useEffect(() => { setAvatarLoadFailed(false); }, [character.id, character.avatar_url]);
  const quoteTextRef = useRef<HTMLDivElement>(null);
  /** Правку цитаты закончили клавишей: поле исчезнет, фокус вернуть на саму цитату. */
  const backToQuoteRef = useRef(false);
  useEffect(() => {
    if (editingQuote && quoteRef.current) {
      autoResize(quoteRef.current);
      quoteRef.current.focus();
    } else if (backToQuoteRef.current) {
      backToQuoteRef.current = false;
      if (quoteTextRef.current) returnToText(quoteTextRef.current);
    }
  }, [editingQuote]);

  const onNameChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const v = e.target.value.replace(/[\r\n]+/g, ' ');
    setName(v);
    onChange({ name: v });
    autoResize(e.target);
  };
  const onQuoteChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const v = e.target.value;
    setQuote(v);
    onChange({ quote: v });
    autoResize(e.target);
  };
  const onRoleChange = (role: CharacterRole) => onChange({ role });

  const addAlias = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed || hasAlias(aliases, trimmed)) { setAliasInput(''); return; }
    const next = [...aliases, trimmed];
    setAliases(next);
    onChange({ aliases: next });
    setAliasInput('');
  };

  const addAliases = (values: string[]) => {
    const added = values.filter((v) => !hasAlias(aliases, v));
    if (added.length === 0) return;
    const next = [...aliases, ...added];
    setAliases(next);
    onChange({ aliases: next });
  };

  const removeAlias = (alias: string) => {
    const next = aliases.filter((a) => a !== alias);
    setAliases(next);
    onChange({ aliases: next });
  };

  const onAliasKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addAlias(aliasInput); }
    else if (e.key === 'Backspace' && aliasInput === '' && aliases.length > 0) removeAlias(aliases[aliases.length - 1]);
  };

  const onAliasChange = (e: ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val.includes(',')) {
      const parts = val.split(',');
      let current = aliases;
      parts.slice(0, -1).forEach((p) => {
        const trimmed = p.trim();
        if (trimmed && !hasAlias(current, trimmed)) current = [...current, trimmed];
      });
      if (current !== aliases) { setAliases(current); onChange({ aliases: current }); }
      setAliasInput(parts[parts.length - 1]);
    } else {
      setAliasInput(val);
    }
  };

  const onAvatarDelete = () => {
    if (offlineNow()) {
      onError('Загрузка и удаление портрета доступны при подключении к сети.');
      return;
    }
    setAskAvatarDelete(true);
  };

  /** Сбой бросает: его показывает окно подтверждения. */
  const onAvatarDeleteConfirmed = async () => {
    setAvatarDeleting(true);
    try {
      await deleteCharacterAvatar(character.id, character.avatar_url!);
      onChange({ avatar_url: null });
      setAskAvatarDelete(false);
    } finally {
      setAvatarDeleting(false);
    }
  };

  const onFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    if (offlineNow()) {
      onError('Загрузка и удаление портрета доступны при подключении к сети.');
      return;
    }
    if (file.size > AVATAR_MAX_FILE_BYTES) { onError('Файл слишком большой. Максимум 2 МБ.'); return; }
    setAvatarUploading(true);
    try {
      const url = await uploadCharacterAvatar(character.id, file);
      onChange({ avatar_url: url });
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setAvatarUploading(false);
    }
  };

  const hasAvatar = Boolean(character.avatar_url?.trim() && !avatarLoadFailed);
  const safeName = (name || '').trim();
  const initials = initialsFromName(safeName);
  const showSilhouette = !hasAvatar && (!safeName || initials === '··');

  return (
    <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: isMobile ? 16 : 32, alignItems: isMobile ? 'center' : 'flex-start', marginBottom: 36 }}>
      <div
        role={readOnly ? undefined : 'button'}
        tabIndex={readOnly ? undefined : 0}
        aria-label={readOnly ? undefined : hasAvatar ? 'Сменить портрет' : 'Загрузить портрет'}
        onClick={readOnly ? undefined : () => fileInputRef.current?.click()}
        onKeyDown={readOnly ? undefined : (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputRef.current?.click(); } }}
        title={readOnly ? undefined : hasAvatar ? 'Сменить портрет' : 'Загрузить портрет'}
        className={`char-portrait${isMobile ? ' char-portrait--mobile' : ''}${avatarBusy ? ' char-portrait--busy' : ''}${readOnly ? ' char-portrait--static' : ''}`}
        style={{ width: isMobile ? 120 : 160, height: isMobile ? 150 : 200 }}
      >
        {hasAvatar && (
          <img
            src={character.avatar_url!}
            alt={name}
            decoding="async"
            data-testid="char-portrait-img"
            ref={(img) => {
              if (img?.complete && img.naturalWidth > 0) {
                img.style.opacity = '1';
              }
            }}
            onLoad={e => { (e.currentTarget as HTMLImageElement).style.opacity = '1'; }}
            onError={() => { setAvatarLoadFailed(true); }}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: 0, transition: 'opacity 0.25s ease' }}
          />
        )}
        {!hasAvatar && (
          showSilhouette ? (
            <div className="char-portrait__placeholder" data-testid="char-portrait-placeholder">
              <Icon name="user" size={48} />
            </div>
          ) : (
            <div className="char-portrait__initials" data-testid="char-portrait-initials">
              {initials}
            </div>
          )
        )}
        {/* Оверлей и кнопка удаления видны по hover/focus через CSS, на таче — всегда (оверлей полосой внизу). */}
        {!readOnly && <div className="char-portrait__overlay">
            {avatarBusy
              ? <span style={{ font: '400 var(--fs-meta) var(--font-ui)' }}>{avatarDeleting ? 'Удаление…' : 'Загрузка…'}</span>
              : <><Icon name="camera" size={20} /><span style={{ font: '400 var(--fs-label) var(--font-ui)', letterSpacing: '0.04em' }}>{hasAvatar ? 'Сменить' : 'Загрузить'}</span></>
            }
        </div>}
        {!readOnly && character.avatar_url && !avatarBusy && (
          <button
            type="button"
            className="char-portrait__delete"
            onClick={(e) => { e.stopPropagation(); onAvatarDelete(); }}
            onKeyDown={(e) => e.stopPropagation()}
            title="Удалить портрет"
            aria-label="Удалить портрет"
          >
            <Icon name="trash" size={11} />
          </button>
        )}
        {!readOnly && <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} onChange={(e) => { void onFileChange(e); }} />}
      </div>

      <div style={{ flex: 1, minWidth: 0, width: isMobile ? '100%' : undefined }}>
        <textarea
          ref={nameRef}
          className="field-large char-name"
          value={name}
          onChange={onNameChange}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
          placeholder="Имя персонажа"
          aria-label="Имя персонажа"
          maxLength={100}
          rows={1}
          readOnly={readOnly}
          autoFocus={!readOnly && !character.name}
          style={{
            display: 'block', width: '100%',
            fontFamily: 'var(--font-serif)', fontWeight: 600,
            fontSize: isMobile ? 'var(--fs-display-sm)' : 'clamp(var(--fs-display-sm), 4vw, var(--fs-display))',
            lineHeight: 1.15, letterSpacing: '-0.018em',
            marginBottom: 12, background: 'transparent',
            color: 'var(--ink)', padding: '4px 0', resize: 'none', overflow: 'hidden',
            overflowWrap: 'anywhere', textAlign: isMobile ? 'center' : 'left',
          }}
        />

        <div className="char-roles" style={{ display: 'flex', alignItems: 'center', justifyContent: isMobile ? 'center' : 'flex-start', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
          {readOnly ? <span className="chip chip--accent">{ROLE_LABELS[character.role]}</span> : (['protagonist', 'secondary', 'minor'] as const).map((r) => (
            <button
              key={r}
              onClick={() => onRoleChange(r)}
              className={'chip tap-area' + (character.role === r ? ' chip--accent' : '')}
              aria-pressed={character.role === r}
            >
              {ROLE_LABELS[r]}
            </button>
          ))}
          {readOnly ? character.age != null && <span style={AGE_STYLE}>Возраст: {character.age}</span> : (
            <label style={AGE_STYLE}>
              Возраст
              <input
                className="input"
                inputMode="numeric"
                autoComplete="off"
                value={age.value}
                onChange={(e) => age.onChange(cleanAge(e.target.value))}
                onBlur={age.onBlur}
                style={{ width: 88 }}
              />
            </label>
          )}
        </div>

        <div style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-10)', padding: '10px 14px', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 10, marginBottom: 6 }}>
            <span style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase' }}>
              Другие имена
            </span>
            {!isMobile && !readOnly && (
              <span style={{ font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--ink-4)' }}>
                — система найдёт упоминания в главах автоматически
              </span>
            )}
            {!readOnly && <button
              type="button"
              onClick={() => setSearch({ id: character.id, count: searchSignal + 1 })}
              disabled={name.length < 2}
              className="alias-find"
              style={{ marginLeft: 'auto', font: '400 var(--fs-meta) var(--font-ui)', color: 'var(--accent)', background: 'transparent', border: 'none', cursor: name.length < 2 ? 'default' : 'pointer', opacity: name.length < 2 ? 0.4 : 1, padding: 0, flexShrink: 0 }}
            >
              найти в тексте
            </button>}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {aliases.map((alias) => (
              <span
                key={alias}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%', padding: '3px 9px', background: 'var(--surface-2)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-full)', font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-2)' }}
              >
                <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{alias}</span>
                {!readOnly && <button
                  type="button"
                  onClick={() => removeAlias(alias)}
                  className="alias-remove-btn"
                  aria-label={`Удалить псевдоним ${alias}`}
                >
                  ×
                </button>}
              </span>
            ))}
            {readOnly && aliases.length === 0 && <span style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-4)' }}>—</span>}
            {!readOnly && <input
              value={aliasInput}
              onChange={onAliasChange}
              onKeyDown={onAliasKeyDown}
              onBlur={() => { if (aliasInput.trim()) addAlias(aliasInput); }}
              aria-label="Псевдонимы персонажа"
              className="alias-input"
              placeholder={aliases.length === 0 ? 'Ваня, Иваныч, Дядя Ваня…' : '+ имя'}
              style={{ flex: '1 1 120px', minWidth: 80, background: 'transparent', border: 'none', outline: 'none', font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink)', padding: '2px 0' }}
            />}
          </div>
          {!readOnly && <NameSuggestionList
            key={`suggestions-${character.id}`}
            // Из пропса, а не из локального состояния: то на кадр отстаёт при смене карточки.
            character={character}
            bookId={bookId}
            searchSignal={searchSignal}
            onAdd={addAliases}
          />}
          {!readOnly && <OldNameNotice key={`old-name-${character.id}`} name={character.name} aliases={aliases} bookId={bookId} onAddAlias={(alias) => addAliases([alias])} />}
        </div>

        {readOnly ? (
          quote && <div style={{ width: '100%', maxWidth: 560, font: '400 var(--fs-lg)/1.65 var(--font-serif)', color: 'var(--ink-2)', fontStyle: 'italic', borderBottom: '1px solid var(--border-soft)', padding: '0 0 6px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{quote}</div>
        ) : editingQuote ? (
          <textarea
            ref={quoteRef}
            value={quote}
            onChange={onQuoteChange}
            onBlur={() => setEditingQuote(false)}
            onKeyDown={(e) => { if (e.key === 'Escape') { backToQuoteRef.current = true; setEditingQuote(false); } }}
            aria-label="Цитата или девиз персонажа"
            placeholder="Цитата или девиз персонажа"
            rows={1}
            className="char-quote"
            style={{ width: '100%', maxWidth: 560, font: '400 var(--fs-lg)/1.65 var(--font-serif)', color: 'var(--ink-2)', fontStyle: 'italic', background: 'transparent', border: 'none', borderBottom: '1px solid var(--border-input)', outline: 'none', resize: 'none', overflow: 'hidden', display: 'block' }}
          />
        ) : (
          <div
            ref={quoteTextRef}
            role="button"
            tabIndex={0}
            className="char-quote"
            aria-label={`Цитата: ${quote || 'не задана'}. Нажмите, чтобы изменить`}
            onClick={() => setEditingQuote(true)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditingQuote(true); } }}
            title="Нажмите, чтобы редактировать"
            style={{ width: '100%', maxWidth: 560, font: '400 var(--fs-lg)/1.65 var(--font-serif)', color: quote ? 'var(--ink-2)' : 'var(--ink-4)', fontStyle: 'italic', borderBottom: '1px solid var(--border-soft)', cursor: 'text', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
          >
            {quote || 'Цитата или девиз персонажа'}
          </div>
        )}
      </div>
      {/* Вне портрета: нажатия внутри него открывают выбор файла. */}
      <ConfirmDialog
        open={askAvatarDelete}
        message="Удалить портрет? Картинка сотрётся, вернуть её можно будет, только загрузив файл заново."
        onConfirm={onAvatarDeleteConfirmed}
        onCancel={() => setAskAvatarDelete(false)}
      />
    </div>
  );
}
