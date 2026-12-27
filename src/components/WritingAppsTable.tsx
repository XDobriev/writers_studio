// Сравнение программ с фильтром по нуждам автора. Описание: docs/features/writing-apps.md.
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { APP_NEEDS, appMisses, APPS_CHECKED, WRITING_APPS, type AppNeed, type WritingApp } from '../data/writingApps';
import { trackGoal } from '../lib/analytics';
import { Icon } from './Icon';

/** Число не отрывается от следующей тройки цифр и знака валюты. */
const price = (text: string) => text.replace(/(\d) (?=[\d₽€])/g, '$1\u00a0');

function Row({ app, needs }: { app: WritingApp; needs: ReadonlySet<AppNeed> }) {
  const { no, unknown } = appMisses(app, needs);
  return (
    <tr className={app.own && 'wapps__own'}>
      <th scope="row">
        {app.own
          ? <Link to={app.source} className="tap-area">{app.name}</Link>
          : <a href={app.source} className="tap-area" target="_blank" rel="noopener noreferrer">{app.name}</a>}
        {app.own && <small>наш продукт</small>}
        {no.length > 0 && <small className="wapps__miss">Не подходит: {no.join(', ')}</small>}
        {unknown.length > 0 && <small className="wapps__miss">Не подтверждено: {unknown.join(', ')}</small>}
      </th>
      <td data-label="Где работает">{app.where}</td>
      <td data-label="Без интернета">{app.offline}</td>
      <td data-label="Герои и мир">{app.heroes}</td>
      <td data-label="Цена">{price(app.price)}</td>
    </tr>
  );
}

export function WritingAppsTable() {
  const [needs, setNeeds] = useState<ReadonlySet<AppNeed>>(new Set());
  const counted = useRef(false);
  const missed = (app: WritingApp) => { const m = appMisses(app, needs); return m.no.length + m.unknown.length; };
  const fit = WRITING_APPS.filter((a) => !missed(a));
  const rest = WRITING_APPS.filter(missed).sort((a, b) => missed(a) - missed(b));

  const toggle = (id: AppNeed) => {
    if (!counted.current) { counted.current = true; trackGoal('apps_filter'); }
    const next = new Set(needs);
    if (!next.delete(id)) next.add(id);
    setNeeds(next);
  };

  return (
    <>
      <section className="asheet wapps" aria-label="Сравнение программ">
        <div className="wapps__bar">
          <div className="wapps__chips" role="group" aria-label="Что для вас важно">
            {APP_NEEDS.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={needs.has(id)} onClick={() => toggle(id)}>
                {needs.has(id) && <Icon name="check" size={14} />}{label}
              </button>
            ))}
          </div>
          <p>
            <span role="status">
              {needs.size ? `Подходят: ${fit.length} из ${WRITING_APPS.length}` : `Программ: ${WRITING_APPS.length}`}
            </span>
            {needs.size > 0 && <button type="button" onClick={() => setNeeds(new Set())}>Сбросить</button>}
          </p>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">Программа</th><th scope="col">Где работает</th><th scope="col">Без интернета</th>
              <th scope="col">Герои и мир</th><th scope="col">Цена</th>
            </tr>
          </thead>
          <tbody>
            {fit.map((a) => <Row key={a.name} app={a} needs={needs} />)}
            {rest.length > 0 && (
              <tr className="wapps__split">
                <td colSpan={5}>{fit.length ? 'Подходят не полностью' : 'Полностью не подходит ни одна. Выше те, что ближе всего'}</td>
              </tr>
            )}
            {rest.map((a) => <Row key={a.name} app={a} needs={needs} />)}
          </tbody>
        </table>
        <div className="asheet__status"><span>Проверено {APPS_CHECKED} на официальных страницах</span></div>
      </section>
      <p className="asheet__foot">
        Название ведёт на страницу, где мы брали сведения. Наша программа стоит первой, остальные по алфавиту.
        Это не все программы для писателей, а те, которые мы проверили.
      </p>
    </>
  );
}
