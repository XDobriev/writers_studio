// Примеры крупных новинок в «Истории изменений». Всё показано на учебной книге «Северный архив».
// Правило из docs/design.md (The Live Example Rule): пример либо работает, либо не похож на кнопку.
import { useState } from 'react';
import type { ExampleId } from '../data/releases';
import { ARTICLE_QUOTE, ARTICLE_WORD, OFFLINE_QUOTE, REPLACE, REPLACE_QUOTES } from '../data/releaseQuotes';
import { NOVEL } from '../data/sample';
import { chapterTitle } from '../data/landingPlaces';
import { LandingMap } from './LandingMap';
import { LandingRelations } from './LandingRelations';

function EncyclopediaExample() {
  return (
    <div className="news-ex news-ex--desk">
      <div className="news-ex__paper news-ex__paper--article">
        <p className="news-ex__title">{chapterTitle(ARTICLE_QUOTE.chapter)}</p>
        <p>{ARTICLE_QUOTE.before}<span className="news-ex__word">{ARTICLE_WORD}</span>{ARTICLE_QUOTE.after}</p>
        <div className="loc-card news-ex__card">
          <div className="loc-card__kind">Улика</div>
          <div className="loc-card__name">{ARTICLE_WORD}</div>
          <p className="loc-card__text">Висит над стойкой в «Серой Цапле». К здешним замкам не подходит.</p>
        </div>
        {ARTICLE_QUOTE.rest.map((line) => <p key={line} className="news-ex__indent">{line}</p>)}
      </div>
    </div>
  );
}

function ReplaceExample() {
  const [off, setOff] = useState<readonly number[]>([]);
  const toggle = (chapter: number) => setOff((list) => (list.includes(chapter) ? list.filter((c) => c !== chapter) : [...list, chapter]));
  return (
    <div className="news-ex news-ex--replace">
      <p className="news-ex__swap">Заменить «{REPLACE.from}» на «{REPLACE.to}»</p>
      <ul>
        {REPLACE_QUOTES.map(({ chapter, before, after }) => {
          const on = !off.includes(chapter);
          return (
            <li key={chapter}>
              <label>
                <input type="checkbox" checked={on} onChange={() => toggle(chapter)} />
                <span>
                  <b>{chapterTitle(chapter)}</b>
                  …{before}{on
                    ? <><del className="book-search__del">{REPLACE.from}</del><ins className="book-search__ins">{REPLACE.to}</ins></>
                    : REPLACE.from}{after}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="news-ex__status" aria-live="polite">Отмечено {REPLACE_QUOTES.length - off.length} из {REPLACE_QUOTES.length}</p>
    </div>
  );
}

function PlacesExample() {
  return <div className="news-ex news-ex--map"><LandingMap /></div>;
}

function ToolsExample() {
  return (
    <div className="news-ex news-ex--tools">
      <div className="news-ex__file">
        <p>{NOVEL.title}.docx</p>
        <ol>{NOVEL.chapters.slice(0, 4).map(({ num, title }) => <li key={num}>{title}</li>)}</ol>
      </div>
      <div className="news-ex__books"><span>FB2</span><span>EPUB</span></div>
    </div>
  );
}

function OfflineExample() {
  return (
    <div className="news-ex news-ex--desk news-ex--offline">
      <div className="news-ex__paper">
        {OFFLINE_QUOTE.paragraphs.map((text, i) => <p key={text} className={i ? 'news-ex__indent' : undefined}>{text}</p>)}
      </div>
      <p className="news-ex__status"><span className="status-dot" aria-hidden="true" />Офлайн · на устройстве</p>
    </div>
  );
}

const EXAMPLES: Record<ExampleId, () => JSX.Element> = {
  encyclopedia: EncyclopediaExample,
  replace: ReplaceExample,
  places: PlacesExample,
  tools: ToolsExample,
  relations: LandingRelations,
  offline: OfflineExample,
};

export function ReleaseExample({ id }: { id: ExampleId }) {
  const Example = EXAMPLES[id];
  return <Example />;
}
