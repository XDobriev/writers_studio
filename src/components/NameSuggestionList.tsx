import { useEffect, useMemo, useRef, useState } from 'react';
import { buildCharacterMatchers, type MatchSource } from '../lib/characterMatching';
import { useChapterTexts, useMatchableCharacters } from '../lib/queries';
import { hasFormsToSuggest, suggestNameFormsAsync, type NameSuggestion } from '../lib/nameSuggestions';
import { normalizeName } from '../lib/nameForms';
import { useSettled } from '../lib/useSettled';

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
  const [hiddenAt, setHiddenAt] = useState<number | null>(null);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [suggestions, setSuggestions] = useState<NameSuggestion[]>([]);
  const [computing, setComputing] = useState(false);
  const lastSearchSignalRef = useRef(0);

  const name = useSettled(character.name);
  const searching = searchSignal > 0;
  const hasName = name.trim().length > 1;

  const matchableQuery = useMatchableCharacters(bookId, hasName || searching);
  const others = useMemo(
    () => (matchableQuery.data ? matchableQuery.data.filter((r) => r.id !== character.id) : null),
    [matchableQuery.data, character.id],
  );

  const characters = useMemo(
    () => (others ? [...others, { id: character.id, name, aliases: character.aliases }] : null),
    [others, character.id, name, character.aliases],
  );
  const needsTexts = searching || (!!characters && hasFormsToSuggest(character.id, characters));

  const chapterTextsQuery = useChapterTexts(bookId, needsTexts);
  const texts = chapterTextsQuery.data ?? null;
  const matchableFailed = matchableQuery.isError && !matchableQuery.isFetching;
  const matchableRefetch = matchableQuery.refetch;
  const textsFailed = chapterTextsQuery.isError && !chapterTextsQuery.isFetching;
  const textsRefetch = chapterTextsQuery.refetch;
  const failed = matchableFailed || (needsTexts && textsFailed);

  useEffect(() => {
    if (searchSignal <= lastSearchSignalRef.current) return;
    lastSearchSignalRef.current = searchSignal;
    if (matchableFailed) void matchableRefetch();
    if (needsTexts && textsFailed) void textsRefetch();
  }, [searchSignal, matchableFailed, matchableRefetch, needsTexts, textsFailed, textsRefetch]);

  useEffect(() => {
    if (!texts || !characters) {
      setSuggestions([]);
      setComputing(false);
      return;
    }
    const controller = new AbortController();
    setComputing(true);
    void suggestNameFormsAsync(
      texts,
      character.id,
      characters,
      { similar: searching },
      { signal: controller.signal },
    ).then((result) => {
      if (controller.signal.aborted || result === null) return;
      setSuggestions(result);
      setComputing(false);
    }).catch(() => {
      if (!controller.signal.aborted) setComputing(false);
    });
    return () => controller.abort();
  }, [texts, characters, character.id, searching]);

  const shared = useMemo(
    () => (characters ? buildCharacterMatchers(characters).get(character.id)?.sharedWords ?? [] : []),
    [characters, character.id],
  );

  if (hiddenAt === searchSignal) return null;
  const fullName = normalizeName(name.trim());
  const namesake = fullName !== '' && !!others?.some((o) => normalizeName(o.name.trim()) === fullName);
  const showList = suggestions.length > 0 && (searching || suggestions.some((s) => s.selected));
  let note: string | null = null;
  if (searching && failed) note = 'Не удалось прочитать главы. Проверьте подключение к сети.';
  else if (searching && (!texts || !characters || computing)) note = 'Поиск…';
  else if (searching && suggestions.length === 0) note = 'Вариантов не найдено';
  if (!showList && !note && !namesake && shared.length === 0) return null;

  const chosen = suggestions.filter((s) => ticks[s.form] ?? s.selected).map((s) => s.form);

  return (
    <div className="name-forms">
      {namesake && (
        <p className="name-forms__note">
          Есть ещё один персонаж с именем «{name.trim()}»: в тексте их не различить, и в главе отмечаются оба.
          Если это разные герои, дайте одному из них более полное имя.
        </p>
      )}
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
