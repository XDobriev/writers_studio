import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CATEGORY_MAX, resolveCategory, type Article, type CategoryFilter } from '../lib/encyclopedia';
import { isFocusLost, returnToText } from '../lib/useModalFocus';
import { Icon } from './Icon';

interface ArticleListProps {
  /** Уже отобранные и отсортированные статьи. */
  articles: Article[];
  activeId: string | null;
  onSelect: (id: string) => void;
  query: string;
  onQuery: (query: string) => void;
  categories: string[];
  hasUncategorized: boolean;
  filter: CategoryFilter;
  onFilter: (filter: CategoryFilter) => void;
  /** Нет — переименовывать нельзя (читатель). Сбой бросает. */
  onRenameCategory?: (from: string, to: string) => Promise<void>;
}

const ALL: CategoryFilter = { kind: 'all' };
const NONE: CategoryFilter = { kind: 'none' };

export function ArticleList({
  articles, activeId, onSelect, query, onQuery, categories, hasUncategorized, filter, onFilter, onRenameCategory,
}: ArticleListProps) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const selected = filter.kind === 'named' ? filter.name : null;
  // Кнопка «Сбросить» исчезает вместе с фокусом: он переходит на «Все», а без категорий — в поиск.
  const allRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Форма переименования исчезает вместе с фокусом: он возвращается на кнопку, которая её открыла.
  const renameRef = useRef<HTMLButtonElement>(null);
  const renameDoneRef = useRef(false);
  useEffect(() => {
    if (renaming || !renameDoneRef.current) return;
    renameDoneRef.current = false;
    if (renameRef.current && isFocusLost(renameRef.current)) returnToText(renameRef.current);
  }, [renaming]);
  const chip = (label: string, value: CategoryFilter, on: boolean) => (
    <button
      key={`${value.kind}:${label}`}
      ref={value.kind === 'all' ? allRef : undefined}
      type="button"
      className={'chip' + (on ? ' chip--accent' : '')}
      aria-pressed={on}
      onClick={() => { setRenaming(null); onFilter(value); }}
    >
      {label}
    </button>
  );

  return (
    <div className="en-list">
      <div className="en-head">
        <label className="en-find">
          <Icon name="search" size={14} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Найти статью"
            aria-label="Найти статью"
          />
        </label>
        {categories.length > 0 && (
          <div className="en-chips" role="group" aria-label="Фильтр по категории">
            {chip('Все', ALL, filter.kind === 'all')}
            {categories.map((c) => chip(c, { kind: 'named', name: c }, selected === c))}
            {hasUncategorized && chip('Без категории', NONE, filter.kind === 'none')}
          </div>
        )}
        {/* Форма не зависит от фильтра: на время записи прежней категории в списке уже нет, а набранное должно дождаться ответа. */}
        {onRenameCategory && (renaming !== null ? (
          <RenameCategory
            key={renaming}
            name={renaming}
            gone={!categories.includes(renaming)}
            others={categories.filter((c) => c !== renaming)}
            onDone={() => { renameDoneRef.current = true; setRenaming(null); }}
            onRename={(to) => onRenameCategory(renaming, to)}
          />
        ) : selected && (
          <button ref={renameRef} type="button" className="en-link" aria-label="Переименовать категорию" onClick={() => setRenaming(selected)}>
            <Icon name="pencil" size={12} /> Переименовать «{selected}»
          </button>
        ))}
      </div>
      {articles.length === 0 ? (
        <div className="en-none">
          <p>Ничего не найдено</p>
          <button type="button" className="btn btn--ghost" onClick={() => { (allRef.current ?? searchRef.current)?.focus(); setRenaming(null); onQuery(''); onFilter(ALL); }}>Сбросить</button>
        </div>
      ) : (
        <ul className="en-rows" aria-label="Статьи">
          {articles.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                data-focus-id={a.id}
                className={'en-row' + (a.id === activeId ? ' en-row--on' : '')}
                aria-current={a.id === activeId ? 'true' : undefined}
                onClick={() => onSelect(a.id)}
              >
                <span className="en-row__name">{a.title.trim() || 'Без названия'}</span>
                {a.category && <span className="en-row__kind">{a.category}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RenameCategory({ name, gone, others, onRename, onDone }: {
  name: string;
  /** Такой категории больше нет: последнюю её статью перенесли в другую. */
  gone: boolean;
  others: string[];
  onRename: (to: string) => Promise<void>;
  onDone: () => void;
}) {
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);
  const target = resolveCategory(value, others);
  const merges = target !== null && others.includes(target);
  // Переименовывать нечего — форма закрывается. После «Готово» категории нет и во время записи, и на миг после отказа: тогда ждём.
  const triedRef = useRef(false);
  useEffect(() => { if (gone && !triedRef.current) onDone(); }, [gone, onDone]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !target) return;
    setBusy(true);
    triedRef.current = true;
    try {
      await onRename(value);
      onDone();
    } catch {
      setBusy(false); // причину показывает страница, поле остаётся с набранным
      if (isFocusLost(fieldRef.current)) fieldRef.current?.focus(); // «Готово» на время записи отключалось
    }
  };

  return (
    <form className="en-rename" onSubmit={(e) => { void submit(e); }}>
      <input
        ref={fieldRef}
        className="input input--sm"
        value={value}
        maxLength={CATEGORY_MAX}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') onDone(); }}
        aria-label="Новое название категории"
        autoFocus
      />
      {merges && !busy && <p className="en-hint" role="status">Категория «{target}» уже есть: статьи объединятся.</p>}
      <div className="en-rename__act">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onDone}>Отмена</button>
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !target}>Готово</button>
      </div>
    </form>
  );
}
