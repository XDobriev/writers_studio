import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { hasAlias } from '../lib/characterNames';
import { ARTICLE_TITLE_MAX, CATEGORY_MAX, resolveCategory, type Article, type ArticlePatch } from '../lib/encyclopedia';
import { useAutoResize } from '../lib/useAutoResize';
import { ArticleChapters } from './ArticleChapters';
import { Icon } from './Icon';

interface ArticleEditorProps {
  article: Article;
  categories: string[];
  onChange: (patch: ArticlePatch) => void;
  status: string;
  statusIsError: boolean;
  readOnly: boolean;
  /** Только что создана: курсор сразу в названии. */
  isNew: boolean;
  /** Нет — кнопка удаления не здесь (телефон) или удалять нельзя. */
  onDelete?: () => void;
}

const parseAliases = (text: string): string[] =>
  text.split(/[,\n]/).map((s) => s.trim()).reduce<string[]>((all, s) => (!s || hasAlias(all, s) ? all : [...all, s]), []);

const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ');

/** Статья, открытая для правки на месте. Монтировать с `key={article.id}`: поля держат набираемое. */
export function ArticleEditor({
  article, categories, onChange, status, statusIsError, readOnly, isNew, onDelete,
}: ArticleEditorProps) {
  const id = useId();
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const resizeTitle = useAutoResize(article.title);
  const resizeBody = useAutoResize(article.body);
  const setTitle = useCallback((node: HTMLTextAreaElement | null) => { titleRef.current = node; resizeTitle(node); }, [resizeTitle]);
  const setBody = useCallback((node: HTMLTextAreaElement | null) => { bodyRef.current = node; resizeBody(node); }, [resizeBody]);

  // Запятую и пробел в конце хранит поле, а в статью идёт уже разобранный список.
  const [aliasText, setAliasText] = useState(article.aliases.join(', '));
  const aliases = readOnly || parseAliases(aliasText).join() !== article.aliases.join() ? article.aliases.join(', ') : aliasText;
  const resizeAliases = useAutoResize(aliases);

  // Категория записывается целиком: по буквам в фильтрах мелькали бы «У», «Ул», «Ули».
  const [categoryDraft, setCategoryDraft] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const draftCategory = (value: string | null) => { draftRef.current = value; setCategoryDraft(value); };
  const commitCategory = (value: string) => {
    const next = resolveCategory(value, categories);
    draftCategory(null);
    if (next !== article.category) onChange({ category: next });
  };
  // «Назад» и перезагрузка снимают поле без blur. Раньше сохранения страницы: layout-очистка идёт
  // до обычных, а capture — до её обработчиков ухода.
  const leaveRef = useRef(() => {});
  leaveRef.current = () => { if (draftRef.current !== null) commitCategory(draftRef.current); };
  useLayoutEffect(() => {
    const leave = () => leaveRef.current();
    window.addEventListener('beforeunload', leave, { capture: true });
    window.addEventListener('pagehide', leave, { capture: true });
    return () => {
      window.removeEventListener('beforeunload', leave, { capture: true });
      window.removeEventListener('pagehide', leave, { capture: true });
      leave();
    };
  }, []);

  useEffect(() => { if (isNew) titleRef.current?.focus(); }, [isNew]);

  return (
    <article className="en-art">
      <div className="en-kindline">
        <input
          className="en-field en-kind"
          list={`${id}-categories`}
          value={categoryDraft ?? article.category ?? ''}
          maxLength={CATEGORY_MAX}
          readOnly={readOnly}
          onChange={(e) => {
            // Выбор из подсказок записываем сразу: уйти с поля автор может и вместе со страницей.
            if (categories.includes(e.target.value)) commitCategory(e.target.value);
            else draftCategory(e.target.value);
          }}
          onBlur={() => { if (categoryDraft !== null) commitCategory(categoryDraft); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); titleRef.current?.focus(); } }}
          placeholder={readOnly ? 'Без категории' : 'Например: предметы, организации, термины'}
          aria-label="Категория"
        />
        <datalist id={`${id}-categories`}>{categories.map((c) => <option key={c} value={c} />)}</datalist>
        <span className={'en-saved' + (statusIsError ? ' en-saved--error' : '')} role="status">{status}</span>
        {onDelete && (
          <button type="button" className="tb-btn" title="Удалить статью" aria-label="Удалить статью" onClick={onDelete}>
            <Icon name="trash" size={15} />
          </button>
        )}
      </div>

      <h1 className="en-title">
        <textarea
          ref={setTitle}
          className="en-field"
          rows={1}
          value={article.title}
          maxLength={ARTICLE_TITLE_MAX}
          readOnly={readOnly}
          onChange={(e) => onChange({ title: oneLine(e.target.value) })}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); bodyRef.current?.focus(); } }}
          placeholder="Название"
          aria-label="Название статьи"
        />
      </h1>

      {(!readOnly || article.aliases.length > 0) && (
        <label className="en-alias">
          <span>Другие названия</span>
          <textarea
            ref={resizeAliases}
            className="en-field"
            rows={1}
            value={aliases}
            readOnly={readOnly}
            onChange={(e) => {
              const text = oneLine(e.target.value);
              setAliasText(text);
              onChange({ aliases: parseAliases(text) });
            }}
            onBlur={() => setAliasText(article.aliases.join(', '))}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
            placeholder="через запятую"
            aria-label="Другие названия"
          />
        </label>
      )}

      <textarea
        ref={setBody}
        className="en-field en-text"
        rows={4}
        value={article.body}
        readOnly={readOnly}
        onChange={(e) => onChange({ body: e.target.value })}
        placeholder={readOnly ? 'Описания пока нет' : 'Что вы решили и не хотите перепутать'}
        aria-label="Описание"
      />

      <label className="en-lower">
        <input
          type="checkbox"
          className="as-checkbox"
          checked={article.match_lowercase}
          disabled={readOnly}
          onChange={(e) => onChange({ match_lowercase: e.target.checked })}
        />
        <span>
          Находить в тексте и со строчной буквы
          <small>Подходит обычным словам. Для названий вроде «Совет» лучше выключить, иначе подсветится и «дал совет».</small>
        </span>
      </label>

      <ArticleChapters article={article} readOnly={readOnly} />
    </article>
  );
}
