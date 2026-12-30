import { useState, useRef, useEffect, useId } from 'react';

const GENRE_LIST = [
  'Фэнтези', 'Фэнтези (городское)', 'Фэнтези (тёмное)', 'Фэнтези (эпическое)',
  'Фантастика', 'Детектив', 'Триллер', 'Хоррор', 'Романтика',
  'Историческая проза', 'Приключения', 'Мистика',
  'Постапокалипсис', 'Антиутопия', 'Лирическая проза', 'Нон-фикшн',
];

const OTHER = 'Другое';

function isCustom(g: string) {
  return g !== OTHER && !GENRE_LIST.some((preset) => preset.toLowerCase() === g.toLowerCase());
}

export function GenrePicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const customVal = value.find(isCustom) ?? '';
  const [customInput, setCustomInput] = useState(customVal);
  const [showCustom, setShowCustom] = useState(customVal !== '');
  const inputRef = useRef<HTMLInputElement>(null);
  const openedByAuthor = useRef(false);
  const labelId = useId();

  // Паспорт книги заполняет поля уже после открытия: без этого свой жанр книги в нём не был виден.
  useEffect(() => {
    setCustomInput(customVal);
    if (customVal) setShowCustom(true);
  }, [customVal]);

  useEffect(() => {
    if (showCustom && openedByAuthor.current) inputRef.current?.focus();
    openedByAuthor.current = false;
  }, [showCustom]);

  const toggle = (genre: string) => {
    if (genre === OTHER) {
      const next = !showCustom;
      openedByAuthor.current = next;
      setShowCustom(next);
      if (!next) {
        setCustomInput('');
        onChange(value.filter((g) => !isCustom(g)));
      }
      return;
    }
    if (value.some((g) => g.toLowerCase() === genre.toLowerCase())) {
      onChange(value.filter((g) => g.toLowerCase() !== genre.toLowerCase()));
    } else {
      onChange([...value, genre]);
    }
  };

  const handleCustomBlur = () => {
    const trimmed = customInput.trim();
    if (!trimmed) setShowCustom(false);
    // Прошли через поле, ничего не поменяв: порядок жанров и остальные свои остаются как были.
    if (trimmed === customVal) return;
    if (!trimmed) onChange(value.filter((g) => g !== customVal));
    else if (customVal) onChange(value.map((g) => (g === customVal ? trimmed : g)));
    else onChange([...value, trimmed]);
  };

  const otherActive = showCustom;
  const allTags = [...GENRE_LIST, OTHER];

  return (
    <div>
      <span id={labelId} className="label">Жанры</span>
      <div className="genre-tags" role="group" aria-labelledby={labelId}>
        {allTags.map((g) => {
          const active = g === OTHER ? otherActive : value.some((v) => v.toLowerCase() === g.toLowerCase());
          return (
            <button
              key={g}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(g)}
              style={{
                padding: '4px 10px',
                borderRadius: 'var(--r-6)',
                fontSize: 'var(--fs-sm)',
                fontFamily: 'var(--font-ui)',
                cursor: 'pointer',
                border: active ? '1px solid var(--accent-deep)' : '1px solid var(--border)',
                background: active ? 'var(--accent-deep)' : 'var(--surface-2)',
                color: active ? 'var(--on-accent)' : 'var(--ink-2)',
                transition: 'background 0.12s, border-color 0.12s, color 0.12s',
              }}
            >
              {g}
            </button>
          );
        })}
      </div>
      {showCustom && (
        <input
          ref={inputRef}
          className="input"
          style={{ marginTop: 8 }}
          value={customInput}
          aria-label="Свой жанр"
          placeholder="Введите свой жанр…"
          onChange={(e) => setCustomInput(e.target.value)}
          onBlur={handleCustomBlur}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); handleCustomBlur(); }
          }}
        />
      )}
    </div>
  );
}
