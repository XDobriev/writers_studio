import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Character } from '../lib/characters';

interface ChapterCharacterPickerProps {
  label: string;
  children: ReactNode;
  choices: readonly Character[];
  /** Подпись пункта: различает тёзок. */
  labelFor?: (character: Character) => string;
  disabled: boolean;
  loading: boolean;
  loadMore?: () => void;
  onChoose: (characterId: string) => void;
  emptyMessage: string;
}

export function ChapterCharacterPicker({
  label, children, choices, labelFor, disabled, loading, loadMore, onChoose, emptyMessage,
}: ChapterCharacterPickerProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    (panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? panelRef.current)?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div
      ref={containerRef}
      className="rp-character-picker"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        close();
      }}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="rp-member-btn rp-character-picker-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-disabled={disabled}
        onClick={() => { if (!disabled) setOpen(!open); }}
      >
        {children}
      </button>
      {open && (
        <div id={id} ref={panelRef} className="rp-character-options" role="group" aria-label={label} tabIndex={-1}>
          {choices.map((character) => (
            <button
              key={character.id}
              type="button"
              className="rp-member-btn"
              onClick={() => {
                close();
                onChoose(character.id);
              }}
            >
              <span className="rp-member-name">{labelFor?.(character) ?? (character.name || 'Без имени')}</span>
            </button>
          ))}
          {loadMore && (
            <button type="button" className="rp-member-btn" aria-disabled={loading} onClick={loadMore}>
              Показать ещё
            </button>
          )}
          {loading && <p role="status">Загружаем персонажей…</p>}
          {!loading && choices.length === 0 && !loadMore && <p>{emptyMessage}</p>}
        </div>
      )}
    </div>
  );
}
