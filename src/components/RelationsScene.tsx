// Отношения героев учебной книги по главам: чем студия отличается от остальных программ.
import { useRef, useState } from 'react';
import { CALCULATOR_EXAMPLE, EXAMPLE_CAST, EXAMPLE_HISTORY } from '../data/calculatorExample';

export function RelationsScene() {
  const [chapter, setChapter] = useState(EXAMPLE_HISTORY[0].chapter);
  const paper = useRef<HTMLElement>(null);
  const { title, html } = CALCULATOR_EXAMPLE.chapters[chapter - 1];
  const history = EXAMPLE_HISTORY.filter((h) => h.chapter <= chapter);
  return (
    <div className="asheet">
      <div className="wapps__chips wapps__chapters" role="group" aria-label="Глава">
        {EXAMPLE_HISTORY.map((h) => (
          <button
            key={h.chapter} type="button" aria-pressed={h.chapter === chapter}
            onClick={() => { setChapter(h.chapter); if (paper.current) paper.current.scrollTop = 0; }}
          >
            Глава <span>{h.chapter}</span>
          </button>
        ))}
      </div>
      <div className="wapps__scene">
        <div className="asheet__desk">
          <article className="asheet__paper" ref={paper} tabIndex={0} aria-label={`Глава ${chapter}. ${title}`}>
            <h2>{title}</h2>
            {/* Текст учебной книги из кода, не пользовательский. */}
            <div dangerouslySetInnerHTML={{ __html: html }} />
          </article>
        </div>
        <aside className="asheet__cast" aria-label="Герои главы">
          <p className="asheet__muted">Герои главы</p>
          {EXAMPLE_CAST[chapter - 1].map((hero) => (
            <div key={hero.name} className="asheet__hero">
              <span className="asheet__avatar" aria-hidden="true">{hero.initials}</span>
              <span><b>{hero.name}</b><small>{hero.about}</small></span>
            </div>
          ))}
          <p className="asheet__muted asheet__muted--rule">Кто Лето для Иней</p>
          <ol className="asheet__history" aria-live="polite">
            {history.map((h, i) => (
              <li key={h.chapter} aria-current={i === history.length - 1 || undefined}>
                <small>Глава <span>{h.chapter}</span></small>{h.label}
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </div>
  );
}
