import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { BookLoadError } from '../components/BookLoadError';
import { ErrorBanner } from '../components/ErrorBanner';
import { FoundHeroRow } from '../components/FoundHeroRow';
import { SameHeroCard } from '../components/SameHeroCard';
import { UpgradeModal } from '../components/UpgradeModal';
import { addFoundHeroes } from '../lib/addFoundHeroes';
import { trackGoal } from '../lib/analytics';
import { useAuth } from '../lib/auth';
import { invalidateCharacterDerived } from '../lib/chapterMutations';
import { syncNewCharacters } from '../lib/crossrefs';
import { toUserMessage } from '../lib/errors';
import { findHeroes, type FoundHero } from '../lib/findHeroes';
import { allowed, mergeHeroes, preselect, withoutKnown } from '../lib/heroSelection';
import { plural } from '../lib/i18n';
import { isPlanLimitError } from '../lib/profiles';
import { canAutoStartTrial, startsAutoTrial, trialNotice } from '../lib/proTrial';
import { countedTwice, linkNames, refuse, sameHeroQuestions, type NameLinks, type SameHeroQuestion } from '../lib/sameHero';
import { QUERY_KEYS, useAllCharacters, useBook, useProfile } from '../lib/queries';
import { countWords } from '../lib/textCount';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useChapterTextEntries } from '../lib/useLocationChapters';
import { newClientUuid } from '../lib/uuid';
import { quoteStart } from '../lib/displayQuote';
import { useFocusIfLost, useHoldFocusWhileDisabled } from '../lib/useModalFocus';
import '../styles/found-heroes.css';

const SHOWN = 10;
const TRIAL_WAIT_MS = 5000;
const NOTICE_MS = 6000;

const heroesWord = (n: number) => `${n.toLocaleString('ru-RU')} ${plural(n, 'герой', 'героя', 'героев')}`;

/** Экран сразу после импорта: сколько в рукописи глав и кто в ней действует. Описание — docs/features/import-heroes.md. */
export default function FoundHeroes() {
  const { id } = useParams<{ id: string }>();
  const bookId = id!;
  const { user } = useAuth();
  const userId = user?.id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: book, error: bookError } = useBook(bookId);
  const { data: profile } = useProfile(userId);
  const { isPro, limits, isOwner } = useBookEntitlements(bookId);
  const texts = useChapterTextEntries(bookId, isOwner);
  const castQuery = useAllCharacters(isOwner ? bookId : undefined);
  const cast = castQuery.data && !castQuery.hasNextPage ? castQuery.data : undefined;

  /** Главы, по которым искали: перечитанные позже тексты не должны разойтись со списком героев. */
  const [chapters, setChapters] = useState<NonNullable<typeof texts.data> | null>(null);
  const [found, setFound] = useState<FoundHero[] | null>(null);
  /** Имена, стоящие в тексте рядом: повод спросить, не один ли это человек. */
  const [links, setLinks] = useState<NameLinks>(new Map());
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  const [searchError, setSearchError] = useState<unknown>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [opened, setOpened] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [openLast, setOpenLast] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; limited: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const [plansOpen, setPlansOpen] = useState(false);
  const [trialLate, setTrialLate] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const ids = useRef(new Map<string, string>());
  const focusNext = useRef<string | null>(null);
  const mounted = useRef(true);
  /** Сколько героев было в книге до этого экрана. */
  const before = useRef(0);

  const latest = useMemo(
    () => texts.data && !texts.isFetching ? [...texts.data].sort((a, b) => a.position - b.position) : null,
    [texts.data, texts.isFetching],
  );
  const volumes = useMemo(() => (chapters ?? []).map(({ title, text }) => ({ title, words: countWords(text) })), [chapters]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Один раз: повторный поиск стёр бы отметки и объединения автора.
  useEffect(() => {
    if (!latest || !cast || found || searchError) return;
    const abort = new AbortController();
    const plain = latest.map((c) => c.text);
    findHeroes(plain, { signal: abort.signal })
      .then(async (all) => {
        const fresh = withoutKnown(all, cast);
        const near = await linkNames(fresh, plain, { signal: abort.signal });
        if (abort.signal.aborted) return;
        setLinks(near);
        before.current = cast.length;
        setChapters(latest);
        setFound(fresh);
        setSelected(preselect(fresh, latest.length));
      })
      .catch((e: unknown) => { if (!abort.signal.aborted) setSearchError(e); });
    return () => abort.abort();
  }, [latest, cast, found, searchError]);

  // Проба включается через секунду-две после импорта: до ответа сервера лимит не показываем.
  const trialExpected = !isPro && !!book && !!userId && canAutoStartTrial(profile) && startsAutoTrial(book, userId);
  useEffect(() => {
    if (!trialExpected) return;
    const timer = setTimeout(() => setTrialLate(true), TRIAL_WAIT_MS);
    return () => clearTimeout(timer);
  }, [trialExpected]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!focusNext.current) return;
    // Вопросов больше нет: карточка исчезла вместе с кнопкой, фокус — на заголовке списка.
    (document.getElementById(focusNext.current) ?? document.getElementById('fh-heroes'))?.focus();
    focusNext.current = null;
  });

  // Кнопки отключены, пока герои добавляются; после сбоя и после окна тарифов нажатой кнопки может уже не быть.
  const pageRef = useRef<HTMLDivElement>(null);
  const title = () => document.getElementById('fh-title');
  useHoldFocusWhileDisabled(!!chapters && !!found, pageRef);
  useFocusIfLost(failure, () => (failure ? title() : null));
  useFocusIfLost(plansOpen, () => (plansOpen ? null : title()));

  if (book && userId && !isOwner) return <Navigate to={`/books/${bookId}`} replace />;
  const loadError = (book ? null : bookError) ?? (texts.data ? null : texts.error) ?? (castQuery.data ? null : castQuery.error) ?? searchError;
  if (loadError) return <BookLoadError error={loadError} backTo={`/books/${bookId}/editor`} backLabel="Открыть книгу" />;
  if (!book || !userId || !chapters || !found) {
    return <div className="as fh fh--loading" role="status">Ищем героев в рукописи…</div>;
  }

  const limited = !isPro && Number.isFinite(limits.maxCharacters) && (trialLate || !trialExpected);
  const room = limited ? limits.maxCharacters - before.current - added.length : Infinity;
  const chosen = allowed(selected, room);
  const heroes = found.filter((h) => !h.place);
  const places = found.filter((h) => h.place);
  const shown = showAll ? heroes : heroes.slice(0, SHOWN);
  const words = volumes.reduce((sum, c) => sum + c.words, 0);
  const trial = trialNotice(profile);
  const questions = sameHeroQuestions(heroes, links, refused);

  const whoId = (key: string) => `hero-${key.replace(/\s/g, '_')}-who`;
  const toggle = (key: string) => setSelected(chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key]);

  const merge = (from: FoundHero, into: string) => {
    const target = heroes.find((h) => h.key === into)!;
    setFound(mergeHeroes(found, from.key, into, countedTwice(from, target, links)));
    // Объединённый герой отмечен, если был отмечен хотя бы один из двоих, и место занимает одно.
    const rest = chosen.filter((k) => k !== from.key);
    setSelected(chosen.includes(from.key) && !rest.includes(into) ? [...rest, into] : rest);
    setOpened(null);
    setNotice(`Объединили: «${from.name}» теперь другое имя героя «${target.name}».`);
    focusNext.current = whoId(into);
  };

  const answer = (question: SameHeroQuestion, same: boolean) => {
    if (same) merge(question.from, question.into.key);
    else {
      setRefused(refuse(refused, question));
      setNotice(`«${question.into.name}» и «${question.from.name}» остаются разными героями.`);
    }
    focusNext.current = 'fh-same';
  };

  const remove = (hero: FoundHero) => {
    const at = shown.indexOf(hero);
    const neighbour = shown[at + 1] ?? shown[at - 1];
    setFound(found.filter((h) => h !== hero));
    setSelected(chosen.filter((k) => k !== hero.key));
    setOpened(null);
    setNotice(`«${hero.name}» убрали из списка. Текст книги не меняется.`);
    focusNext.current = neighbour ? whoId(neighbour.key) : 'fh-title';
  };

  const placeToHero = (hero: FoundHero) => {
    setFound(found.map((h) => (h === hero ? { ...h, place: false } : h)));
    setSelected([...chosen, hero.key]);
    // Редкое имя оказалось бы под кнопкой «Показать ещё».
    setShowAll(true);
    focusNext.current = whoId(hero.key);
  };

  const leave = (goal: string, newIds: readonly string[]) => {
    trackGoal(goal);
    if (newIds.length) {
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.characters(bookId) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.hasAnyCharacter(userId) });
      invalidateCharacterDerived(queryClient, bookId);
      void syncNewCharacters(bookId, newIds)
        .then(() => Promise.all([
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterCharactersAll() }),
          queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterMembersAll() }),
        ]))
        .catch(() => { /* связи пересчитаются при следующей правке главы */ });
    }
    if (!mounted.current) return;
    const chapter = openLast ? chapters.at(-1) : chapters[0];
    // replace: «назад» из редактора ведёт на полку, а не снова на этот экран.
    navigate(`/books/${bookId}/editor${chapter ? `?chapter=${chapter.id}` : ''}`, { replace: true });
  };

  const add = async () => {
    const picked = heroes.filter((h) => chosen.includes(h.key));
    const done: string[] = [];
    setBusy(true);
    setOpened(null);
    setFailure(null);
    try {
      await addFoundHeroes({
        bookId,
        userId,
        position: before.current + added.length,
        heroes: picked.map((h) => {
          if (!ids.current.has(h.key)) ids.current.set(h.key, newClientUuid());
          return { id: ids.current.get(h.key)!, name: h.name, aliases: h.also };
        }),
        onAdded: (c) => { done.push(c.id); },
      });
      leave('import_heroes_add', [...added, ...done]);
    } catch (e) {
      const finished = new Set(picked.slice(0, done.length).map((h) => h.key));
      setAdded([...added, ...done]);
      setFound(found.filter((h) => !finished.has(h.key)));
      setSelected(chosen.filter((k) => !finished.has(k)));
      const progress = done.length ? `Добавили ${done.length} из ${picked.length}. ` : '';
      setFailure({ message: progress + toUserMessage(e), limited: isPlanLimitError(e) });
      setBusy(false);
    }
  };

  const skip = () => leave(added.length ? 'import_heroes_add' : 'import_heroes_skip', added);

  return (
    <div ref={pageRef} className="as fh">
      <main className="fh-page">
        {/* Целиком длинное название занимало на телефоне больше половины экрана, и герои уходили вниз. */}
        <h1 className="fh-title" id="fh-title" tabIndex={-1}>«{quoteStart(book.title, 50)}» теперь в студии</h1>
        <p className="fh-sum">
          {chapters.length.toLocaleString('ru-RU')} {plural(chapters.length, 'глава', 'главы', 'глав')}, {words.toLocaleString('ru-RU')} {plural(words, 'слово', 'слова', 'слов')}.
          {heroes.length > 0 && ` Имён, которые повторяются в тексте: ${heroes.length}.`}
        </p>
        {trial?.kind === 'active' && (
          <p className="fh-plan">
            До {new Date(trial.endsAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })} у вас бесплатный Pro: героев можно добавить сколько угодно, и потом они останутся в книге.
          </p>
        )}
        {limited && heroes.length > 0 && (
          <p className="fh-plan">
            На бесплатном тарифе в книге {heroesWord(limits.maxCharacters)}. {room > 0 ? 'Отметили самых частых, выбор можно поменять.' : 'Все места уже заняты.'}{' '}
            <button type="button" className="fh-link fh-link--accent" onClick={() => setPlansOpen(true)}>Посмотреть Pro</button>
          </p>
        )}

        {heroes.length > 0 ? (
          <section aria-labelledby="fh-heroes">
            <div className="fh-bar">
              <h2 className="fh-h2" id="fh-heroes" tabIndex={-1}>Кто в книге</h2>
              <button
                type="button"
                className="fh-link"
                disabled={busy}
                onClick={() => setSelected(chosen.length ? [] : preselect(heroes, chapters.length))}
              >
                {chosen.length ? 'Снять все отметки' : 'Отметить частых'}
              </button>
            </div>
            {questions[0] && (
              <SameHeroCard
                question={questions[0]}
                left={questions.length - 1}
                busy={busy}
                onSame={() => answer(questions[0], true)}
                onDifferent={() => answer(questions[0], false)}
              />
            )}
            <p className="fh-hint">Отметьте героев, для которых завести карточки. Полоски показывают, в каких главах имя встречается чаще.</p>
            {chapters.length > 1 && (
              <div className="fh-scale" aria-hidden="true"><span><span>глава 1</span><span>глава {chapters.length}</span></span></div>
            )}
            <ul className="fh-list">
              {shown.map((hero) => (
                <FoundHeroRow
                  key={hero.key}
                  hero={hero}
                  others={heroes.filter((h) => h !== hero)}
                  chapters={volumes}
                  checked={chosen.includes(hero.key)}
                  disabled={busy || (chosen.length >= room && !chosen.includes(hero.key))}
                  busy={busy}
                  open={opened === hero.key}
                  onToggle={() => toggle(hero.key)}
                  onOpen={() => setOpened(opened === hero.key ? null : hero.key)}
                  onMerge={(into) => merge(hero, into)}
                  onRemove={() => remove(hero)}
                />
              ))}
            </ul>
            {heroes.length > shown.length && (
              <button
                type="button"
                className="btn fh-more"
                onClick={() => { focusNext.current = whoId(heroes[SHOWN].key); setShowAll(true); }}
              >
                Показать ещё {heroes.length - shown.length}
              </button>
            )}
          </section>
        ) : (
          <p className="fh-none">
            {before.current + added.length > 0 ? 'Новых имён, которые повторяются в тексте, не нашлось.' : 'Имён, которые повторяются в тексте, не нашлось.'}{' '}
            Героев можно завести самому, студия подсветит их в главах.
          </p>
        )}

        {places.length > 0 && (
          <section className="fh-places" aria-labelledby="fh-places">
            <h2 className="fh-h3" id="fh-places">Похоже на места, а не на героев</h2>
            <ul>
              {places.map((place) => (
                <li key={place.key}>
                  {place.name}{' '}
                  <button type="button" className="fh-link" disabled={busy || chosen.length >= room} aria-label={`${place.name}: это герой`} onClick={() => placeToHero(place)}>это герой</button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>

      <footer className="fh-foot">
        <div className="fh-foot-in">
          {failure && (
            <div className="fh-failure">
              <ErrorBanner message={failure.message} onDismiss={() => setFailure(null)} />
              {failure.limited && <button type="button" className="btn" onClick={() => setPlansOpen(true)}>Посмотреть Pro</button>}
            </div>
          )}
          <div className="fh-state">
            {heroes.length > 0 && <span role="status">{chosen.length ? `Отмечено: ${heroesWord(chosen.length)}` : 'Никто не отмечен'}</span>}
            {chapters.length > 1 && (
              <label className="fh-chapter">
                Открыть{' '}
                <select value={openLast ? 'last' : 'first'} disabled={busy} onChange={(e) => setOpenLast(e.target.value === 'last')}>
                  <option value="first">первую главу</option>
                  <option value="last">последнюю главу</option>
                </select>
              </label>
            )}
          </div>
          <div className="fh-acts">
            {chosen.length > 0 ? (
              <>
                <button type="button" className="btn btn--ghost" disabled={busy} onClick={skip}>Без героев</button>
                <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void add()}>
                  {busy ? 'Добавляем…' : `Добавить ${chosen.length} ${plural(chosen.length, 'героя', 'героев', 'героев')}`}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn--primary" onClick={skip}>Открыть книгу</button>
            )}
          </div>
        </div>
      </footer>
      <div className="fh-toast" role="status" data-shown={notice !== ''}>{notice}</div>
      {plansOpen && <UpgradeModal onClose={() => setPlansOpen(false)} />}
    </div>
  );
}
