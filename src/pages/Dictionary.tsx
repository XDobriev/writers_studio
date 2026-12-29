import { useState, useMemo, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { useProfile, QUERY_KEYS } from '../lib/queries';
import { normalizeName } from '../lib/nameForms';
import { addWordToDictionary, removeWordFromDictionary, type Profile } from '../lib/profiles';
import { plural } from '../lib/i18n';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { toUserMessage } from '../lib/errors';
import { useFocusAfterDelete } from '../lib/useModalFocus';

function groupByLetter(words: string[]): [string, string[]][] {
  const sorted = [...words].sort((a, b) => a.localeCompare(b, 'ru', { sensitivity: 'base' }));
  const map = new Map<string, string[]>();
  for (const w of sorted) {
    const letter = w[0]?.toUpperCase() ?? '#';
    const arr = map.get(letter) ?? [];
    arr.push(w);
    map.set(letter, arr);
  }
  return Array.from(map.entries());
}

/** Сколько слово остаётся выделенным после добавления. */
const NEW_WORD_MS = 2500;

/** Прокручивает список к строке, если её не видно между закреплённой шапкой и низом экрана (или клавиатурой телефона). */
function revealRow(row: HTMLElement, head: HTMLElement) {
  const { top, bottom, height } = row.getBoundingClientRect();
  const from = head.getBoundingClientRect().bottom;
  const screen = window.visualViewport;
  const to = screen ? screen.offsetTop + screen.height : window.innerHeight;
  if (top >= from && bottom <= to) return;
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollBy({ top: top + height / 2 - (from + to) / 2, behavior: calm ? 'auto' : 'smooth' });
}

export default function Dictionary() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: profile, isError: loadFailed, error: loadError, refetch } = useProfile(user?.id);
  const loaded = profile !== undefined;

  const [newWord, setNewWord] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const addingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { error, setError, clearError } = useErrorState();

  // Список по алфавиту: в длинном новое слово оказывается за экраном, и непонятно, сохранилось ли оно.
  const [added, setAdded] = useState<{ word: string } | null>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const addedRowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!added) return;
    // Автор уже в поиске или на другой кнопке — список под ним не двигаем.
    if (addedRowRef.current && headRef.current && document.activeElement === inputRef.current) revealRow(addedRowRef.current, headRef.current);
    const timer = window.setTimeout(() => setAdded(null), NEW_WORD_MS);
    return () => window.clearTimeout(timer);
  }, [added]);

  const words = useMemo(() => profile?.user_dictionary ?? [], [profile?.user_dictionary]);

  const filtered = useMemo(() => {
    // Пробел в конце ставит клавиатура телефона, «ё» часто набирают как «е».
    const q = normalizeName(search.trim());
    return q ? words.filter(w => normalizeName(w).includes(q)) : words;
  }, [words, search]);

  const groups = useMemo(() => groupByLetter(filtered), [filtered]);

  // Слов не осталось — фокус на заголовке, а не в поле: на телефоне поле открыло бы клавиатуру.
  const titleRef = useRef<HTMLSpanElement>(null);
  const focusAfterDelete = useFocusAfterDelete(useMemo(() => words.map((id) => ({ id })), [words]), titleRef);

  // Правим и откатываем только своё слово: возврат прежнего списка целиком отменил бы и то,
  // что автор успел сделать, пока запрос шёл.
  const updateWords = (userId: string, change: (current: string[]) => string[]) =>
    queryClient.setQueryData<Profile>(QUERY_KEYS.profile(userId), old =>
      old ? { ...old, user_dictionary: change(old.user_dictionary) } : old
    );
  const withWord = (word: string) => (current: string[]) => (current.includes(word) ? current : [...current, word]);
  const withoutWord = (word: string) => (current: string[]) => current.filter(w => w !== word);

  const handleAdd = async () => {
    if (!user || !newWord.trim() || addingRef.current) return;
    const word = newWord.trim().toLowerCase();
    // Курсор остаётся в поле и после кнопки: слова обычно добавляют по нескольку подряд.
    inputRef.current?.focus();
    clearError();
    if (words.includes(word)) { setNewWord(''); setDuplicate(word); return; }
    addingRef.current = true;
    setAdding(true);
    updateWords(user.id, withWord(word));
    setNewWord('');
    try {
      await addWordToDictionary(user.id, word);
      // Новое слово должно быть видно сразу: скрытое поиском принимают за несохранённое.
      // Если за время записи набрали другой запрос, его не трогаем.
      if (!normalizeName(word).includes(normalizeName(search.trim()))) setSearch(now => (now === search ? '' : now));
      setAdded({ word });
    } catch (e) {
      updateWords(user.id, withoutWord(word));
      setNewWord(newWord);
      setError(toUserMessage(e, 'Не удалось добавить слово. Попробуйте ещё раз.'));
    } finally {
      addingRef.current = false;
      setAdding(false);
    }
  };

  const handleRemove = async (word: string) => {
    if (!user) return;
    clearError();
    setDuplicate(null);
    focusAfterDelete(word, groups.flatMap(([, group]) => group.map((id) => ({ id }))));
    updateWords(user.id, withoutWord(word));
    try {
      await removeWordFromDictionary(user.id, word);
    } catch (e) {
      updateWords(user.id, withWord(word));
      setError(toUserMessage(e, 'Не удалось удалить слово. Попробуйте ещё раз.'));
    }
  };

  const wordCount = words.length;

  return (
    <div className="as" style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <div style={{ maxWidth: 560, margin: '0 auto', paddingBottom: 80 }}>

        {/* Сообщение об ошибке закреплено вместе с шапкой: слово удаляют и в самом низу длинного списка.
            Поле ввода тоже: список прокручивается к новому слову, а слова добавляют по нескольку подряд. */}
        <div ref={headRef} style={{ position: 'sticky', top: 0, background: 'var(--bg)', zIndex: 10, display: 'flow-root' }}>
        <header style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '20px 24px 16px',
          borderBottom: '1px solid var(--border-soft)',
        }}>
          <button
            // Открыли из закладки или новой вкладки: возвращаться некуда, ведём на полку.
            onClick={() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate('/books'))}
            aria-label="Назад"
            className="tap-area"
            style={{
              display: 'flex', alignItems: 'center', gap: 5,
              font: '500 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)',
              background: 'none', border: 'none', cursor: 'pointer',
              padding: '4px 8px 4px 4px', borderRadius: 'var(--r-2)', flexShrink: 0,
              transition: 'color 0.15s',
            }}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
              <polyline points="10 4 6 8 10 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            Назад
          </button>
          <span style={{ flex: 1, font: '600 var(--fs-lg) var(--font-ui)', color: 'var(--ink)', letterSpacing: '-0.01em' }}>
            <span ref={titleRef} tabIndex={-1}>Словарь</span>
          </span>
          {wordCount > 0 && (
            <span style={{
              font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.08em',
              color: 'var(--ink-3)', background: 'var(--surface-2)',
              border: '1px solid var(--border-soft)', borderRadius: 'var(--r-full)',
              padding: '2px 9px', flexShrink: 0,
            }}>
              {wordCount} {plural(wordCount, 'слово', 'слова', 'слов')}
            </span>
          )}
        </header>
        {error && <ErrorBanner message={error} onDismiss={clearError} size="sm" style={{ margin: '12px 24px 0' }} />}
        <div style={{ padding: '20px 24px 12px' }}>
          {/* Add form */}
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              ref={inputRef}
              className="input"
              value={newWord}
              onChange={e => { setNewWord(e.target.value); setDuplicate(null); }}
              onKeyDown={e => { if (e.key === 'Enter') handleAdd(); }}
              aria-label="Новое слово"
              placeholder="Новое слово…"
              // Не disabled на время записи: заблокированное поле теряет фокус, а телефон прячет клавиатуру.
              readOnly={adding}
              disabled={!loaded}
              style={{ flex: 1, fontSize: 'var(--fs-ui)' }}
            />
            <button
              className="btn btn--primary"
              onClick={handleAdd}
              disabled={adding || !loaded || !newWord.trim()}
              style={{ flexShrink: 0, height: 44, fontSize: 'var(--fs-ui)', padding: '0 18px' }}
            >
              Добавить
            </button>
          </div>
          {/* Блок есть всегда: программа чтения с экрана объявляет только изменение уже стоящего на странице. */}
          <div role="status" style={{ marginTop: duplicate ? 8 : 0, font: '400 var(--fs-sm)/1.5 var(--font-ui)', color: 'var(--ink-2)', overflowWrap: 'anywhere' }}>
            {duplicate && `Слово «${duplicate}» уже есть в словаре.`}
          </div>
        </div>
        </div>

        <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>

          {/* Search */}
          <div style={{ position: 'relative' }}>
            <svg
              width="14" height="14" viewBox="0 0 16 16" fill="none"
              style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-4)', pointerEvents: 'none' }}
            >
              <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5"/>
              <path d="M10.5 10.5L13 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
            </svg>
            <input
              ref={searchRef}
              className="input"
              value={search}
              onChange={e => setSearch(e.target.value)}
              aria-label="Поиск по словарю"
              placeholder="Найти в словаре…"
              style={{ width: '100%', fontSize: 'var(--fs-ui)', paddingLeft: 34 }}
            />
          </div>

          <div style={{ height: 1, background: 'var(--border-soft)' }} />

          {!loaded && (loadFailed ? (
            <SectionEmptyState title="Словарь не загрузился." description={`Ваши слова на месте. ${toUserMessage(loadError, 'Сервер не ответил. Попробуйте ещё раз.')}`}>
              <button className="btn btn--primary" onClick={() => void refetch()}>Повторить</button>
            </SectionEmptyState>
          ) : (
            <div style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', textAlign: 'center', padding: '48px 0' }}>Загрузка…</div>
          ))}

          {/* Empty state — no words yet */}
          {loaded && wordCount === 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: '48px 0', color: 'var(--ink-3)', textAlign: 'center' }}>
              <span style={{ font: '400 var(--fs-ui) var(--font-ui)' }}>Словарь пуст.</span>
              <span style={{ font: '400 var(--fs-sm) var(--font-ui)' }}>
                Добавьте слова, которые редактор не должен подчёркивать.
              </span>
            </div>
          )}

          {/* No search results */}
          {wordCount > 0 && filtered.length === 0 && (
            <SectionEmptyState title="Ничего не найдено">
              {/* Кнопка исчезнет вместе с фокусом, поэтому курсор переходит в поле поиска. */}
              <button className="btn btn--ghost" onClick={() => { setSearch(''); searchRef.current?.focus(); }}>Очистить поиск</button>
            </SectionEmptyState>
          )}

          {/* Word list grouped by letter */}
          {groups.map(([letter, groupWords]) => (
            <div key={letter} style={{ marginTop: 4 }}>
              <div style={{
                font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.14em',
                color: 'var(--ink-4)', padding: '4px 10px 2px',
                textTransform: 'uppercase',
              }}>
                {letter}
              </div>
              {groupWords.map(word => (
                <div key={word} ref={word === added?.word ? addedRowRef : undefined} className={`dict-row${word === added?.word ? ' dict-row--new' : ''}`}>
                  <span style={{ flex: 1, font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-2)', padding: '9px 10px', letterSpacing: '0.01em', overflowWrap: 'anywhere' }}>
                    {word}
                  </span>
                  <button
                    className="dict-del"
                    data-focus-id={word}
                    onClick={() => handleRemove(word)}
                    // Фокус переходит на следующее слово: зажатый Enter удалил бы их все.
                    onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }}
                    aria-label={`Удалить «${word}»`}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          ))}

        </div>
      </div>
    </div>
  );
}
