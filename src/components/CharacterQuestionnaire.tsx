// Анкета персонажа: вопросы и герой в сцене. Описание: docs/features/character-sheet.md.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CHARACTER_QUESTIONS, EXAMPLE_AGE, EXAMPLE_NAME, type CharacterQuestion } from '../data/characterQuestions';
import { trackGoal } from '../lib/analytics';
import { ROLE_LABELS, type CharacterRole } from '../lib/characterRoles';
import {
  cleanAge, cleanAnswer, EMPTY_SHEET, heroInitials, isStarted, sheetFileName, sheetText, type HeroField, type HeroSheet,
} from '../lib/characterSheet';
import { triggerDownload } from '../lib/download';
import { clearPendingHero, loadPendingHero, savePendingHero, type HeroDraft } from '../lib/pendingHero';
import { newClientUuid } from '../lib/uuid';
import { ConfirmDialog } from './ConfirmDialog';
import { findHero, HeroCard, HeroScene } from './HeroScene';
import { Icon } from './Icon';
import '../styles/author-sheet.css';
import '../styles/hero-sheet.css';

const SIGNUP = '/login?tab=signup';
const SAVE_DELAY = 300;
const EXCERPT_LIMIT = 5000;

const newDraft = (full = false): HeroDraft => ({
  sheet: EMPTY_SHEET, full, heroId: newClientUuid(), bookId: newClientUuid(), saveRequested: false,
});

function AnswerField({ question, value, onChange, onFocus }: {
  question: CharacterQuestion;
  value: string;
  onChange: (value: string) => void;
  onFocus: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  const id = `hq-${question.id}`;
  return (
    <div className="hq__f">
      <label className="label" htmlFor={id}>{question.label}</label>
      <p className="hq__ask" id={`${id}-hint`}>{question.question}</p>
      <textarea
        ref={field} id={id} className="input" rows={2} aria-describedby={`${id}-hint`} placeholder={question.example}
        value={value} onFocus={onFocus} onChange={(e) => onChange(cleanAnswer(e.target.value))}
      />
      <details>
        <summary>Ещё вопросы<Icon name="chevd" size={14} /></summary>
        <ul>{question.more.map((q) => <li key={q}>{q}</li>)}</ul>
      </details>
    </div>
  );
}

export function CharacterQuestionnaire() {
  const navigate = useNavigate();
  const [draft, setDraft] = useState(newDraft);
  const [active, setActive] = useState<HeroField | null>(null);
  /** Отрывок автора; null — показана наша сцена. Не хранится. */
  const [excerpt, setExcerpt] = useState<string | null>(null);
  const [stored, setStored] = useState(true);
  const [nameMissing, setNameMissing] = useState(false);
  /** Анкета длиннее экрана: сообщение стоит у нажатой кнопки, вверху или внизу. */
  const [error, setError] = useState<{ text: string; place: 'top' | 'bottom' } | null>(null);
  const [noStorage, setNoStorage] = useState(false);
  const [busy, setBusy] = useState<'download' | 'save' | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const desk = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const counted = useRef(false);
  /** Правка, которой ещё нет в хранилище. */
  const unsaved = useRef<HeroDraft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const { sheet, full } = draft;
  const started = isStarted(sheet);
  const questions = CHARACTER_QUESTIONS.filter((q) => full || q.short);
  const done = [sheet.name, sheet.age, ...questions.map((q) => sheet[q.id])].filter((v) => v.trim()).length;
  const found = useMemo(() => (excerpt === null ? null : findHero(excerpt, sheet.name)), [excerpt, sheet.name]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = unsaved.current;
    unsaved.current = null;
    if (!next) return;
    // Человек сам стёр все ответы: хранить нечего.
    if (isStarted(next.sheet)) void savePendingHero(next).then(setStored);
    else void clearPendingHero();
  }, []);

  useEffect(() => {
    void loadPendingHero().then((saved) => {
      // Уже печатают: набранное важнее прошлого черновика.
      if (saved && !touched.current) setDraft(saved);
    });
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [flush]);

  // Высокая карточка: лист прилипает нижним краем, иначе конец ответа был бы под экраном.
  useEffect(() => {
    const el = desk.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const place = () => { el.style.top = `${Math.min(0, window.innerHeight - el.offsetHeight)}px`; };
    const observer = new ResizeObserver(place);
    observer.observe(el);
    window.addEventListener('resize', place);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); };
  }, []);

  const change = (next: HeroDraft) => {
    touched.current = true;
    setDraft(next);
    unsaved.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY);
  };
  const edit = (patch: Partial<HeroSheet>) => {
    if (!counted.current) { counted.current = true; trackGoal('hero_start'); }
    if (patch.name?.trim()) setNameMissing(false);
    change({ ...draft, sheet: { ...sheet, ...patch } });
  };

  const download = async (blank: boolean, place: 'top' | 'bottom' = 'top') => {
    if (busy) return;
    setBusy('download');
    setError(null);
    try {
      const { buildSheetDocx } = await import('../lib/characterSheetDocx');
      const target = blank ? EMPTY_SHEET : sheet;
      triggerDownload(await buildSheetDocx(target), sheetFileName(target));
      trackGoal(blank ? 'hero_blank' : 'hero_download');
    } catch {
      setError({ text: 'Файл не скачался. Проверьте связь и попробуйте ещё раз.', place });
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(sheetText(sheet));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
      trackGoal('hero_copy');
    } catch {
      setError({ text: 'Браузер не дал скопировать текст. Скачайте анкету файлом: кнопка вверху.', place: 'bottom' });
    }
  };

  const save = async () => {
    if (busy) return;
    if (!sheet.name.trim()) {
      setNameMissing(true);
      nameField.current?.focus();
      return;
    }
    trackGoal('hero_save_click');
    setBusy('save');
    // Отложенная запись вернула бы черновик без просьбы сохранить.
    clearTimeout(timer.current);
    unsaved.current = null;
    const saved = await savePendingHero({ ...draft, saveRequested: true });
    setBusy(null);
    if (saved) navigate(SIGNUP, { state: { heroSaved: true } });
    else setNoStorage(true);
  };

  const clear = () => {
    clearTimeout(timer.current);
    unsaved.current = null;
    void clearPendingHero();
    setDraft(newDraft(full));
    setActive(null);
    setNameMissing(false);
    setNoStorage(false);
    setConfirmClear(false);
  };

  const card = { sheet, full, active };
  const hint = !found
    ? 'В студии карточка открывается прямо из текста. Все ответы сохранятся в ней.'
    : found.count > 0
      ? `Студия нашла имя в отрывке: ${found.count}. Падежи она узнаёт сама.`
      : !sheet.name.trim()
        ? 'Впишите имя героя вверху анкеты.'
        : excerpt?.trim() ? 'Этого имени в отрывке нет.' : 'Вставьте абзац, и студия найдёт в нём героя.';

  return (
    <div>
      <section className="asheet hq ym-hide-content ym-disable-keys" aria-label="Анкета персонажа">
        <div className="asheet__bar hq__bar">
          <span className="asheet__avatar hq__avatar" aria-hidden="true">{heroInitials(started ? sheet.name : EXAMPLE_NAME)}</span>
          <div className="hq__name">
            <label className="label" htmlFor="hq-name">Имя героя</label>
            <input
              ref={nameField} id="hq-name" className="input" autoComplete="off" maxLength={100} placeholder={EXAMPLE_NAME}
              value={sheet.name} aria-invalid={nameMissing || undefined} aria-describedby={nameMissing ? 'hq-name-error' : undefined}
              onChange={(e) => edit({ name: cleanAnswer(e.target.value) })}
            />
          </div>
          <div className="hq__age">
            <label className="label" htmlFor="hq-age">Возраст</label>
            <input
              id="hq-age" className="input" inputMode="numeric" autoComplete="off" placeholder={EXAMPLE_AGE}
              value={sheet.age} onChange={(e) => edit({ age: cleanAge(e.target.value) })}
            />
          </div>
          <div className="hq__role">
            <label className="label" htmlFor="hq-role">Роль</label>
            <select id="hq-role" className="input" value={sheet.role} onChange={(e) => edit({ role: e.target.value as CharacterRole })}>
              {Object.entries(ROLE_LABELS).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
            </select>
          </div>
          <div className="asheet__actions">
            <button type="button" className="btn" onClick={() => void download(!started)} aria-busy={busy === 'download'}>
              {started ? 'Скачать DOCX' : 'Скачать бланк'}
            </button>
            <button type="button" className="btn btn--primary" onClick={() => void save()} aria-busy={busy === 'save'}>Сохранить в книгу</button>
          </div>
        </div>

        {nameMissing && <p className="asheet__error" id="hq-name-error" role="alert">Впишите имя героя, чтобы сохранить его в книгу.</p>}
        {error?.place === 'top' && <p className="asheet__error" role="alert">{error.text}</p>}
        {noStorage && (
          <div className="asheet__notice" role="alert">
            <p>
              Браузер не дал сохранить анкету: возможно, открыто приватное окно или на устройстве нет места.
              Скачайте её или скопируйте, после входа ответы придётся вставить в карточку вручную.
            </p>
            <button type="button" className="btn" onClick={() => navigate(SIGNUP)}>Продолжить без анкеты</button>
          </div>
        )}

        <div className="hq__body">
          <div className="hq__form">
            <div className="hq__mode" role="group" aria-label="Длина анкеты">
              <div className="asheet__seg">
                <button type="button" aria-pressed={!full} onClick={() => change({ ...draft, full: false })}>Краткая</button>
                <button type="button" aria-pressed={full} onClick={() => change({ ...draft, full: true })}>Полная</button>
              </div>
              <span className="asheet__muted">Серым показан пример</span>
            </div>
            {questions.map((q) => (
              <AnswerField key={q.id} question={q} value={sheet[q.id]} onFocus={() => setActive(q.id)} onChange={(value) => edit({ [q.id]: value })} />
            ))}
          </div>

          <div className="asheet__desk hq__desk" ref={desk}>
            <article className="asheet__paper hq__paper" aria-label="Герой в сцене">
              {found ? (
                <>
                  {found.paragraphs.map((parts, i) => <p key={i}>{parts}</p>)}
                  {found.count > 0 && <HeroCard {...card} />}
                </>
              ) : <HeroScene {...card} />}
              {excerpt !== null && (
                <div className="hq__own">
                  <label htmlFor="hq-excerpt">Вставьте абзац, где есть ваш герой</label>
                  <textarea
                    id="hq-excerpt" rows={8} maxLength={EXCERPT_LIMIT} autoFocus value={excerpt}
                    placeholder="Например: Об этом Иней не сказала никому…" onChange={(e) => setExcerpt(e.target.value)}
                  />
                </div>
              )}
            </article>
            <div className="hq__desknote">
              <p role="status">{hint}</p>
              <button type="button" className="asheet__more" onClick={() => setExcerpt(excerpt === null ? '' : null)}>
                {excerpt === null ? 'Попробовать на своём отрывке' : 'Вернуть сцену'}
              </button>
            </div>
          </div>
        </div>

        {error?.place === 'bottom' && <p className="asheet__error hq__error-low" role="alert">{error.text}</p>}
        <div className="asheet__status">
          <span>
            <i className="status-dot" aria-hidden="true" />
            {!started ? 'Пример' : stored ? 'Черновик в этом браузере' : 'Черновик не сохраняется'}
          </span>
          <span>Заполнено: {done} из {questions.length + 2}</span>
          <button type="button" className="hq__copy" onClick={() => void copy()}>
            {copied ? 'Скопировано' : started ? 'Скопировать текстом' : 'Скопировать бланк'}
          </button>
          {started && <button type="button" onClick={() => setConfirmClear(true)}>Очистить</button>}
        </div>
      </section>
      <p className="asheet__foot">
        Анкета хранится 7 дней и только в этом браузере, поэтому входите в нём же.
        На сервер она попадёт, когда вы сохраните героя в книгу.
        {started && <> <button type="button" className="hq__link" onClick={() => void download(true, 'bottom')}>Скачать пустой бланк (DOCX)</button></>}
      </p>
      <ConfirmDialog
        open={confirmClear}
        message="Стереть все ответы анкеты? Вернуть их не получится."
        confirmLabel="Стереть"
        onConfirm={clear}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}
