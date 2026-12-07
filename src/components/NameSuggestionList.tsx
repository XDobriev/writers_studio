import { useEffect, useMemo, useState } from 'react';
import { buildCharacterMatchers, type MatchSource } from '../lib/characterMatching';
import { listMatchableCharacters, loadChapterTexts } from '../lib/crossrefs';
import { hasFormsToSuggest, suggestNameForms } from '../lib/nameSuggestions';

const NAME_SETTLE_MS = 600;

/** Имя в поле набирают по буквам: считаем формы, когда ввод остановился. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), NAME_SETTLE_MS);
    return () => clearTimeout(id);
  }, [value]);
  return settled;
}

/**
 * Предложения в «другие имена». Монтировать с `key` по id персонажа.
 * Сам показывается, когда есть что отметить или имя общее с другим персонажем;
 * `searchSignal` > 0 — автор нажал «найти в тексте».
 */
export function NameSuggestionList({ character, bookId, searchSignal, onAdd }: {
  character: MatchSource;
  bookId: string;
  searchSignal: number;
  onAdd: (forms: string[]) => void;
}) {
  const [others, setOthers] = useState<MatchSource[] | null>(null);
  const [texts, setTexts] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hiddenAt, setHiddenAt] = useState<number | null>(null);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const name = useSettled(character.name);
  const searching = searchSignal > 0;
  const hasName = name.trim().length > 1;

  useEffect(() => {
    if (!hasName && !searchSignal) return;
    let active = true;
    listMatchableCharacters(bookId)
      .then((rows) => { if (active) setOthers(rows.filter((r) => r.id !== character.id)); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [bookId, character.id, hasName, searchSignal]);

  const characters = useMemo(
    () => (others ? [...others, { id: character.id, name, aliases: character.aliases }] : null),
    [others, character.id, name, character.aliases],
  );
  const needsTexts = searching || (!!characters && hasFormsToSuggest(character.id, characters));

  useEffect(() => {
    if (!needsTexts) return;
    let active = true;
    setFailed(false);
    loadChapterTexts(bookId)
      .then((loaded) => { if (active) setTexts(loaded); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [bookId, needsTexts, searchSignal]);

  const suggestions = useMemo(
    () => (texts && characters ? suggestNameForms(texts, character.id, characters, { similar: searching }) : []),
    [texts, characters, character.id, searching],
  );
  const shared = characters ? buildCharacterMatchers(characters).get(character.id)?.sharedWords ?? [] : [];

  if (hiddenAt === searchSignal) return null;
  const showList = suggestions.length > 0 && (searching || suggestions.some((s) => s.selected));
  let note: string | null = null;
  if (searching && failed) note = 'Не удалось прочитать главы. Проверьте подключение к сети.';
  else if (searching && (!texts || !characters)) note = 'Поиск…';
  else if (searching && suggestions.length === 0) note = 'Вариантов не найдено';
  if (!showList && !note && shared.length === 0) return null;

  const chosen = suggestions.filter((s) => ticks[s.form] ?? s.selected).map((s) => s.form);

  return (
    <div className="name-forms">
      {shared.map((word) => (
        <p key={word} className="name-forms__note">
          «{word}» есть и у другого персонажа, поэтому отдельно не засчитывается. Добавьте это имя в «другие имена» тому, о ком речь.
        </p>
      ))}
      {note && <p className="name-forms__note" role="status">{note}</p>}
      {showList && (
        <>
          <p className="name-forms__note">Имя встречается в других формах. Отметьте те, что про этого героя:</p>
          <ul className="name-forms__list">
            {suggestions.map((s) => (
              <li key={s.form}>
                <label className="name-forms__row">
                  <input
                    type="checkbox"
                    className="as-checkbox"
                    checked={ticks[s.form] ?? s.selected}
                    onChange={(e) => setTicks((prev) => ({ ...prev, [s.form]: e.target.checked }))}
                  />
                  <span className="name-forms__form">{s.form}</span>
                  <span className="name-forms__count" title="Сколько раз в книге">{s.count}</span>
                  <span className="name-forms__snippet">{s.snippet}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="name-forms__actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setHiddenAt(searchSignal)}>
              Скрыть
            </button>
            <button type="button" className="btn btn--primary btn--sm" disabled={chosen.length === 0} onClick={() => onAdd(chosen)}>
              Добавить {chosen.length}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
