import { useState, useRef, useEffect } from 'react';
import { toUserMessage } from '../lib/errors';

interface SeriesNameEditProps {
  name: string;
  /** Бросает ошибку, если имя не записалось: поле остаётся открытым и показывает причину. */
  onRename: (next: string) => Promise<void>;
}

/**
 * Инлайн-переименование серии в подписи группы на Home (вместе с кавычками).
 * Не держит серверное имя в состоянии: draft живёт только на время правки и
 * сбрасывается от `name` при каждом входе в режим редактирования. Поле
 * закрывается только после ответа сервера — набранное при сбое не теряется.
 */
export function SeriesNameEdit({ name, onRename }: SeriesNameEditProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ draft: string; message: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLSpanElement>(null);
  const returnFocus = useRef(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      buttonRef.current?.focus();
    }
  }, [editing]);

  const close = (focusButton: boolean) => {
    returnFocus.current = focusButton;
    setFailure(null);
    setEditing(false);
  };

  const commit = async () => {
    if (inFlight.current) return;
    const next = draft.trim();
    if (!next || next === name) {
      close(document.activeElement === inputRef.current);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setFailure(null);
    try {
      await onRename(next);
      close(document.activeElement === inputRef.current);
    } catch (e) {
      setFailure({ draft, message: toUserMessage(e, 'Не удалось переименовать серию. Попробуйте ещё раз.') });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <>
        «<button
          ref={buttonRef}
          type="button"
          className="series-name-edit"
          onClick={() => { setDraft(name); setEditing(true); }}
          title={`Переименовать серию: ${name}`}
          aria-label={`Переименовать серию: ${name}`}
        >
          {name}
        </button>»
      </>
    );
  }

  return (
    <>
      «<input
        ref={inputRef}
        className="series-name-input"
        value={draft}
        readOnly={saving}
        aria-busy={saving}
        aria-invalid={failure ? true : undefined}
        onChange={(e) => setDraft(e.target.value)}
        // После сбоя уход из поля сам запрос не повторяет: для этого есть кнопка и Enter.
        onBlur={(e) => {
          if (failure?.draft === draft || errorRef.current?.contains(e.relatedTarget)) return;
          void commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void commit(); }
          if (e.key === 'Escape' && !saving) { e.preventDefault(); close(true); }
        }}
        aria-label="Название серии"
      />»
      {failure && (
        // preventDefault: нажатие на «Отмена» не уводит фокус из поля, иначе уход отправил бы отменяемое имя.
        <span ref={errorRef} className="series-name-error" onMouseDown={(e) => e.preventDefault()}>
          <span role="alert">{failure.message}</span>
          <button type="button" className="btn btn--sm" onClick={() => { inputRef.current?.focus(); void commit(); }}>Повторить</button>
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => close(true)}>Отмена</button>
        </span>
      )}
    </>
  );
}
