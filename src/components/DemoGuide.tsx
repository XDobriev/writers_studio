// «Попробуйте сами» — полоса под шапкой демо. Стоит в потоке страницы и ничего не закрывает.
// Узкий экран: одна строка со следующим шагом, список шагов раскрывается по кнопке.
import { useState } from 'react';
import { GUIDE_STEPS, type GuideStep } from '../lib/demoGuide';
import { Icon } from './Icon';
import { OwnBookLinks } from './OwnBookLinks';

const LABELS: Record<GuideStep, string> = {
  character: 'Нажмите на имя Иней Ворон',
  relations: 'Проследите её отношения с Лето',
  map: 'Найдите на карте исчезнувшую Корну',
};

export function DemoGuide({ done, onStep, onClose }: {
  done: readonly GuideStep[];
  /** `byKeyboard` — шаг выбрали с клавиатуры: подвести к нему нужно фокусом. */
  onStep: (step: GuideStep, byKeyboard: boolean) => void;
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const next = GUIDE_STEPS.find((s) => !done.includes(s));
  const run = (step: GuideStep, byKeyboard: boolean) => { setExpanded(false); onStep(step, byKeyboard); };

  return (
    <section className="demo-guide" aria-label="Попробуйте сами" data-expanded={expanded || undefined}>
      <div className="demo-guide__bar">
        <span className="demo-guide__title">{next ? 'Попробуйте сами' : 'Теперь на своей книге'}</span>
        <span className="demo-guide__count" role="status" aria-label={`Пройдено ${done.length} из ${GUIDE_STEPS.length}`}>
          {done.length} из {GUIDE_STEPS.length}
        </span>
        <button
          type="button"
          className="demo-guide__next"
          onClick={(e) => (next ? run(next, e.detail === 0) : setExpanded((v) => !v))}
        >
          {next ? LABELS[next] : 'Попробуйте на своей книге'}
        </button>
        <button
          type="button"
          className="demo-guide__icon demo-guide__toggle"
          aria-expanded={expanded}
          aria-label={next ? 'Все шаги' : 'Как начать'}
          onClick={() => setExpanded((v) => !v)}
        >
          <Icon name="chevd" size={16} />
        </button>
        <button type="button" className="demo-guide__icon demo-guide__close" aria-label="Скрыть подсказки" title="Скрыть подсказки" onClick={onClose}>×</button>
      </div>
      {next ? (
        <ol className="demo-guide__body">
          {GUIDE_STEPS.map((step, i) => {
            const isDone = done.includes(step);
            return (
              <li key={step}>
                <button type="button" className="demo-guide__step" data-done={isDone || undefined} onClick={(e) => run(step, e.detail === 0)}>
                  <span className="demo-guide__mark" aria-hidden="true">{isDone ? <Icon name="check" size={12} /> : i + 1}</span>
                  {LABELS[step]}
                  {isDone && <span className="sr-only">, сделано</span>}
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="demo-guide__body demo-guide__own">
          <OwnBookLinks place="guide" />
          <p>Одна книга бесплатно навсегда, банковская карта не нужна.</p>
        </div>
      )}
    </section>
  );
}
