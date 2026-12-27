// Генератор имён на публичной странице. Описание: docs/features/name-generator.md.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { trackGoal } from '../lib/analytics';
import { EMPTY_SHEET, isStarted } from '../lib/characterSheet';
import { clashes, generateNames, parseTaken, seededRandom, type NameGender, type NameKind } from '../lib/nameGenerator';
import { loadPendingHero, savePendingHero, type HeroDraft } from '../lib/pendingHero';
import { useSettled } from '../lib/useSettled';
import { newClientUuid } from '../lib/uuid';
import { ConfirmDialog } from './ConfirmDialog';
import '../styles/author-sheet.css';
import '../styles/name-generator.css';

const COUNT = 12;
const KINDS: readonly [NameKind, string][] = [
  ['russian', 'Русские'], ['english', 'Английские'], ['fantasy', 'Фэнтези'], ['city', 'Города'],
];
const GENDERS: readonly [NameGender, string][] = [['female', 'Женские'], ['male', 'Мужские']];
const START = { kind: 'fantasy' as NameKind, gender: 'female' as NameGender, surname: true };
type Target = 'sheet' | 'book';

export function NameGenerator() {
  const navigate = useNavigate();
  const [options, setOptions] = useState(START);
  const [heroes, setHeroes] = useState('');
  const [names, setNames] = useState(() => generateNames({ ...START, taken: [] }, COUNT, seededRandom(9)));
  const [chosen, setChosen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** В анкете лежит другой герой: спрашиваем, прежде чем заменить. Не чистится: закрываясь, окно ещё видно. */
  const [replace, setReplace] = useState<{ hero: string; target: Target } | null>(null);
  const [asking, setAsking] = useState(false);
  const seen = useRef(new Set(names));

  const { kind, gender, surname } = options;
  const city = kind === 'city';
  const settledHeroes = useSettled(heroes);
  const taken = city ? [] : parseTaken(settledHeroes);
  const similar = names.some((name) => clashes(name, taken));

  const show = (next: typeof options, busy: readonly string[], keep: readonly string[] = []) => {
    const request = { ...next, taken: busy, keep };
    let list = generateNames({ ...request, seen: seen.current }, COUNT);
    // Словарь показан целиком: начинаем заново.
    if (list.length < COUNT) {
      seen.current.clear();
      list = generateNames(request, COUNT);
    }
    list.forEach((name) => seen.current.add(name));
    setNames(list);
    setCopied(false);
    setError(null);
    if (chosen && !list.includes(chosen)) setChosen(null);
  };
  const change = (patch: Partial<typeof options>) => {
    const next = { ...options, ...patch };
    setOptions(next);
    show(next, next.kind === 'city' ? [] : parseTaken(heroes));
  };
  // Меняются только имена, которые спутаются с героями: остальные человек уже читает.
  const dropSimilar = useRef(() => {});
  dropSimilar.current = () => {
    if (similar) show(options, taken, names.filter((name) => !clashes(name, taken)));
  };
  // Ждём паузу в наборе: на «Ин» пропали бы «Нина» и «Яна», хотя героя зовут Иней.
  useEffect(() => dropSimilar.current(), [settledHeroes]);
  const more = () => {
    trackGoal('names_more');
    show(options, city ? [] : parseTaken(heroes));
  };

  const copy = async () => {
    if (!chosen) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(chosen);
      setCopied(true);
      trackGoal('names_copy');
    } catch {
      setError('Браузер не дал скопировать имя. Выделите его и скопируйте вручную.');
    }
  };

  const hand = async (target: Target, draft: HeroDraft | null) => {
    if (!chosen) return;
    const base = draft ?? {
      sheet: EMPTY_SHEET, full: false, heroId: newClientUuid(), bookId: newClientUuid(), saveRequested: false,
    };
    const saved = await savePendingHero({ ...base, sheet: { ...base.sheet, name: chosen }, saveRequested: target === 'book' });
    if (saved && target === 'book') navigate('/login?tab=signup', { state: { heroSaved: true } });
    else if (saved) navigate('/anketa-personazha');
    else setError('Браузер не дал запомнить имя: возможно, открыто приватное окно. Скопируйте его.');
  };
  const send = async (target: Target) => {
    setError(null);
    trackGoal(target === 'book' ? 'names_save_click' : 'names_sheet_click');
    const draft = await loadPendingHero();
    const hero = draft?.sheet.name.trim();
    if (hero && hero !== chosen) { setReplace({ hero, target }); setAsking(true); }
    // Анкета заполнена, а имени в ней нет: за ним сюда и пришли.
    else await hand(target, draft && isStarted(draft.sheet) ? draft : null);
  };

  return (
    // Вопрос о замене анкеты называет героя: от Вебвизора закрыт и он.
    <div className="ym-hide-content ym-disable-keys">
      <section className="asheet ngen" aria-label="Генератор имён">
        <div className="asheet__bar ngen__bar">
          <div className="asheet__seg" role="group" aria-label="Какие имена">
            {KINDS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={kind === id} onClick={() => change({ kind: id })}>{label}</button>
            ))}
          </div>
          {!city && (
            <div className="asheet__seg" role="group" aria-label="Пол героя">
              {GENDERS.map(([id, label]) => (
                <button key={id} type="button" aria-pressed={gender === id} onClick={() => change({ gender: id })}>{label}</button>
              ))}
            </div>
          )}
          {(kind === 'russian' || kind === 'english') && (
            <label className="ngen__check">
              <input type="checkbox" checked={surname} onChange={(e) => change({ surname: e.target.checked })} />
              С фамилией
            </label>
          )}
          <button type="button" className="btn btn--primary ngen__more" onClick={more}>{city ? 'Ещё названия' : 'Ещё имена'}</button>
        </div>

        {!city && (
          <div className="ngen__heroes">
            <label className="label" htmlFor="ngen-heroes">Кто уже есть в книге</label>
            <input
              id="ngen-heroes" className="input" autoComplete="off" maxLength={500} placeholder="Например: Иней, Лето"
              aria-describedby="ngen-heroes-hint" value={heroes} onChange={(e) => setHeroes(e.target.value)}
            />
            <p className="asheet__muted" id="ngen-heroes-hint" role="status">
              {similar
                ? 'Непохожих имён не хватило: часть списка начинается с тех же букв, что у ваших героев.'
                : taken.length > 0
                  ? 'Похожие имена и те же первые буквы убраны.'
                  : 'Уберём похожие имена и те же первые буквы, чтобы читатель не путал героев.'}
            </p>
          </div>
        )}

        <ul className="ngen__list" aria-label={city ? 'Названия' : 'Имена'}>
          {names.map((name) => (
            <li key={name}>
              <button type="button" aria-pressed={chosen === name} onClick={() => { setChosen(name); setCopied(false); setError(null); }}>{name}</button>
            </li>
          ))}
        </ul>

        <div className={chosen ? 'ngen__chosen ngen__chosen--on' : 'ngen__chosen'}>
          {chosen ? (
            <>
              {/* В панели, а не над ней: панель прилипает к низу экрана, и сообщение осталось бы под краем. */}
              {error && <p className="asheet__error" role="alert">{error}</p>}
              <b>{chosen}</b>
              <div className="asheet__actions">
                <button type="button" className="btn" onClick={() => void copy()}>{copied ? 'Скопировано' : 'Скопировать'}</button>
                {!city && <button type="button" className="btn" onClick={() => void send('sheet')}>Заполнить анкету</button>}
                {!city && <button type="button" className="btn btn--primary" onClick={() => void send('book')}>Сохранить в книгу</button>}
              </div>
            </>
          ) : <p>{city ? 'Нажмите на название, чтобы скопировать его.' : 'Нажмите на имя, чтобы скопировать его или завести героя.'}</p>}
        </div>
      </section>
      <p className="asheet__foot">
        Имена собирает сама страница из словарей и правил, без нейросети. Список ваших героев никуда не отправляется и не сохраняется.
      </p>
      <ConfirmDialog
        open={asking}
        message={`В анкете уже есть ${replace?.hero}. Начать новую анкету для имени ${chosen}? Прежние ответы сотрутся.`}
        confirmLabel="Начать новую"
        onConfirm={async () => {
          if (replace) await hand(replace.target, null);
          setAsking(false);
        }}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
