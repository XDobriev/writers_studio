import { useEffect, useRef, useState } from 'react';
import { useAutoResize } from '../lib/useAutoResize';

interface CharacterFieldCardProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  warn?: boolean;
  hint?: string;
  readOnly?: boolean;
}

export function CharacterFieldCard({ label, value, onChange, warn, hint, readOnly }: CharacterFieldCardProps) {
  const [local, setLocal] = useState(value);
  const initialRef = useRef(value);
  const textRef = useAutoResize(local);

  useEffect(() => {
    if (value !== initialRef.current) {
      setLocal(value);
      initialRef.current = value;
    }
  }, [value]);

  return (
    <div className={`char-field-card${warn ? ' char-field-card--warn' : ''}`}>
      <div className="char-field-card__head">
        {warn && <span className="char-field-card__dot" />}
        <span className="char-field-card__label">{label}</span>
      </div>
      {hint && !local && !readOnly && (
        <div className="char-field-card__hint">{hint}</div>
      )}
      <textarea
        ref={textRef}
        className="char-field-card__text"
        value={local}
        readOnly={readOnly}
        onChange={(e) => { setLocal(e.target.value); onChange(e.target.value); }}
        rows={5}
        placeholder="—"
        aria-label={label}
      />
    </div>
  );
}
