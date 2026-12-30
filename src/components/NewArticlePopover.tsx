import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from './ConfirmDialog';
import { ErrorBanner } from './ErrorBanner';
import { UpgradePrompt } from './UpgradePrompt';
import { ARTICLE_TITLE_MAX, CATEGORY_MAX, articleCategories, findArticleByTitle, resolveCategory, type Article } from '../lib/encyclopedia';
import { findMentionedArticle, type TextAnchor } from '../lib/articleMentions';
import { toUserMessage } from '../lib/errors';
import { useArticleMutations } from '../lib/useArticleMutations';
import { useAuth } from '../lib/auth';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useEscapeToClose } from '../lib/useEscapeToClose';
import { trapTab } from '../lib/useModalFocus';
import { useAutoResize } from '../lib/useAutoResize';

interface Props {
  bookId: string;
  articles: Article[];
  /** Выделенное в тексте главы, уже очищенное. */
  title: string;
  anchor: TextAnchor;
  /** Окно закрыто: вызывающий убирает его и возвращает курсор в текст. */
  onClose: () => void;
}

/** Новая статья энциклопедии из выделенного в главе текста. Монтировать с новым `key` на каждое выделение. */
export function NewArticlePopover({ bookId, articles, title: selected, anchor, onClose }: Props) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { limits, ownerPlan } = useBookEntitlements(bookId);
  // Считается один раз: своя же только что созданная статья не должна подменить форму.
  const [existing] = useState(() => findMentionedArticle(articles, selected));
  const [blocked, setBlocked] = useState(!existing && articles.length >= limits.maxArticles);
  const [limitReached, setLimitReached] = useState(false);
  // Включив пробу, UpgradePrompt зовёт следом и onClose: это не отказ от статьи.
  const trialStarted = useRef(false);

  const [title, setTitle] = useState(selected);
  const [chosen, setChosen] = useState<string | null>(null);
  const [own, setOwn] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { onCreate } = useArticleMutations({
    bookId, userId: user?.id, articles,
    onError: (e) => setError(toUserMessage(e)),
    onPlanLimit: () => setLimitReached(true),
  });

  const categories = useMemo(() => articleCategories(articles), [articles]);
  const taken = !busy && !!findArticleByTitle(articles, title);
  const headingId = useId();

  const requestClose = () => {
    if (busy) return;
    if (body.trim()) setConfirming(true);
    else onClose();
  };
  useEscapeToClose(!blocked, requestClose);
  const typed = !!body.trim();
  useEffect(() => {
    if (!typed) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [typed]);

  const panelRef = useRef<HTMLDivElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useAutoResize(body);
  useLayoutEffect(() => {
    if (blocked) return;
    // На телефоне клавиатура сразу закрыла бы шторку: поле откроет сам автор.
    const phone = window.matchMedia?.('(max-width: 768px)').matches;
    (phone ? panelRef.current : panelRef.current?.querySelector('textarea') ?? panelRef.current)?.focus({ preventScroll: true });
  }, [blocked]);

  // Отключённая кнопка теряет фокус: на время запроса держит его окно, после сбоя — «Добавить».
  // Сохраняли клавишей Enter из поля — курсор остаётся в нём.
  useEffect(() => {
    const at = document.activeElement;
    if (busy) {
      if (at === document.body || at === submitRef.current) panelRef.current?.focus({ preventScroll: true });
    } else if (error && at === panelRef.current) submitRef.current?.focus();
  }, [busy, error]);

  // Под выделением, а если снизу не помещается — над ним; всегда в пределах окна. Описание растёт — окно
  // остаётся с той же стороны от слова: перескок посреди набора сбил бы с мысли.
  const [place, setPlace] = useState({ x: anchor.left, y: anchor.bottom + 8 });
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const below = anchor.bottom + 8;
    let over: boolean | null = null;
    const fit = () => {
      const { width, height } = panel.getBoundingClientRect();
      const x = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
      const above = anchor.top - height - 8;
      const lowest = Math.max(8, window.innerHeight - height - 8);
      over ??= below > lowest && above >= 8;
      const y = over ? Math.max(8, above) : Math.min(below, lowest);
      setPlace((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [anchor, blocked]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !title.trim() || taken) return;
    setBusy(true);
    setError(null);
    const created = await onCreate({
      title: title.trim(), category: resolveCategory(own, categories) ?? chosen, body: body.trim(),
    });
    if (created) onClose();
    else setBusy(false);
  };

  const upgrade = (
    <UpgradePrompt
      open={blocked || limitReached}
      feature="encyclopedia"
      ownerPlan={ownerPlan}
      onClose={() => { if (blocked && !trialStarted.current) onClose(); setLimitReached(false); }}
      onTrialActivated={() => { trialStarted.current = true; setBlocked(false); }}
    />
  );
  if (blocked) return upgrade;

  return createPortal(
    <>
      <div
        className="na-layer"
        role="presentation"
        onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); requestClose(); } }}
      >
        <div
          ref={panelRef}
          className="na-panel ym-hide-content"
          role="dialog"
          aria-modal="true"
          aria-labelledby={headingId}
          tabIndex={-1}
          style={{ '--na-x': `${place.x}px`, '--na-y': `${place.y}px` } as CSSProperties}
          onKeyDown={(e) => trapTab(e)}
        >
          {existing ? (
            <>
              <div id={headingId} className="na-over">Уже есть в энциклопедии</div>
              <div className="na-title">{existing.title.trim() || existing.aliases[0]}</div>
              <div className="na-act">
                <button type="button" className="btn btn--ghost" onClick={onClose}>Закрыть</button>
                <button type="button" className="btn btn--primary" onClick={() => navigate(`/books/${bookId}/encyclopedia?article=${existing.id}`)}>
                  Открыть статью
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={(e) => { void submit(e); }}>
              <div id={headingId} className="na-over">Новая статья</div>
              <input
                className="na-title na-title--field"
                aria-label="Название статьи"
                value={title}
                maxLength={ARTICLE_TITLE_MAX}
                autoComplete="off"
                onChange={(e) => setTitle(e.target.value)}
              />
              {taken && <p className="na-taken">Статья с таким названием уже есть.</p>}
              <div className="na-chips" role="group" aria-label="Категория">
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={'chip' + (chosen === c ? ' chip--accent' : '')}
                    aria-pressed={chosen === c}
                    onClick={() => { setChosen(chosen === c ? null : c); setOwn(''); }}
                  >
                    {c}
                  </button>
                ))}
                <input
                  className="na-own"
                  aria-label="Своя категория"
                  placeholder={categories.length ? 'или впишите свою' : 'Категория, если нужна'}
                  value={own}
                  maxLength={CATEGORY_MAX}
                  autoComplete="off"
                  onChange={(e) => { setOwn(e.target.value); setChosen(null); }}
                />
              </div>
              <textarea
                ref={bodyRef}
                className="input na-body"
                aria-label="Описание"
                placeholder="Что важно помнить"
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
                }}
              />
              {error && <ErrorBanner size="sm" message={error} />}
              <div className="na-act">
                <button type="button" className="btn btn--ghost" onClick={requestClose} disabled={busy}>Отмена</button>
                <button ref={submitRef} type="submit" className="btn btn--primary" disabled={busy || taken || !title.trim()} aria-busy={busy}>Добавить</button>
              </div>
            </form>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        message="Закрыть без сохранения? Описание статьи пропадёт."
        confirmLabel="Закрыть"
        onConfirm={onClose}
        onCancel={() => setConfirming(false)}
      />
      {upgrade}
    </>,
    document.body,
  );
}
