import { useState, useMemo, useRef } from 'react';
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

export default function Dictionary() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: profile, isError: loadFailed, refetch } = useProfile(user?.id);
  const loaded = profile !== undefined;

  const [newWord, setNewWord] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { error, setError, clearError } = useErrorState();

  const words = useMemo(() => profile?.user_dictionary ?? [], [profile?.user_dictionary]);

  const filtered = useMemo(() => {
    // Пробел в конце ставит клавиатура телефона, «ё» часто набирают как «е».
    const q = normalizeName(search.trim());
    return q ? words.filter(w => normalizeName(w).includes(q)) : words;
  }, [words, search]);

  const groups = useMemo(() => groupByLetter(filtered), [filtered]);

  const handleAdd = async () => {
    if (!user || !newWord.trim() || addingRef.current) return;
    const word = newWord.trim().toLowerCase();
    // Курсор остаётся в поле и после кнопки: слова обычно добавляют по нескольку подряд.
    inputRef.current?.focus();
    if (words.includes(word)) { setNewWord(''); return; }
    addingRef.current = true;
    setAdding(true);
    clearError();
    const prev = queryClient.getQueryData<Profile>(QUERY_KEYS.profile(user.id));
    queryClient.setQueryData<Profile>(QUERY_KEYS.profile(user.id), old =>
      old ? { ...old, user_dictionary: [...old.user_dictionary, word] } : old
    );
    setNewWord('');
    try {
      await addWordToDictionary(user.id, word);
    } catch (e) {
      if (prev) queryClient.setQueryData<Profile>(QUERY_KEYS.profile(user.id), prev);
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
    const prev = queryClient.getQueryData<Profile>(QUERY_KEYS.profile(user.id));
    queryClient.setQueryData<Profile>(QUERY_KEYS.profile(user.id), old =>
      old ? { ...old, user_dictionary: old.user_dictionary.filter(w => w !== word) } : old
    );
    try {
      await removeWordFromDictionary(user.id, word);
    } catch (e) {
      if (prev) queryClient.setQueryData<Profile>(QUERY_KEYS.profile(user.id), prev);
      setError(toUserMessage(e, 'Не удалось удалить слово. Попробуйте ещё раз.'));
    }
  };

  const wordCount = words.length;

  return (
    <div className="as" style={{ minHeight: '100dvh', background: 'var(--bg)' }}>
      <div style={{ maxWidth: 560, margin: '0 auto', paddingBottom: 80 }}>

        {/* Сообщение об ошибке закреплено вместе с шапкой: слово удаляют и в самом низу длинного списка */}
        <div style={{ position: 'sticky', top: 0, background: 'var(--bg)', zIndex: 10, display: 'flow-root' }}>
        <header style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '20px 24px 16px',
          borderBottom: '1px solid var(--border-soft)',
        }}>
          <button
            onClick={() => navigate(-1)}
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
            Словарь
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
        {error && <ErrorBanner message={error} onDismiss={clearError} size="sm" style={{ margin: '12px 24px 8px' }} />}
        </div>

        <div style={{ padding: '20px 24px 0', display: 'flex', flexDirection: 'column', gap: 12 }}>

          {/* Add form */}
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              ref={inputRef}
              className="input"
              value={newWord}
              onChange={e => setNewWord(e.target.value)}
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
            <SectionEmptyState title="Словарь не загрузился." description="Ваши слова на месте. Проверьте интернет и попробуйте ещё раз.">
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
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '48px 0', color: 'var(--ink-4)' }}>
              <span style={{ font: '400 var(--fs-ui) var(--font-ui)' }}>Ничего не найдено</span>
            </div>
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
                <div key={word} className="dict-row">
                  <span style={{ flex: 1, font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-2)', padding: '9px 10px', letterSpacing: '0.01em', overflowWrap: 'anywhere' }}>
                    {word}
                  </span>
                  <button
                    className="dict-del"
                    onClick={() => handleRemove(word)}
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
