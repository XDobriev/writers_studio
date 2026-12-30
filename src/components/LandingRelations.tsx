// Живой пример на лендинге и странице /svyazi-personazhey: отношения двух героев учебной книги меняются от главы к главе.
// Данные те же, что в демо и в учебной книге (sampleRelations.ts).
import { useState } from 'react';
import { INEY_LETO_HISTORY as STAGES } from '../data/sampleRelations';

export function LandingRelations() {
  const [active, setActive] = useState(0);
  const stage = STAGES[active];
  return (
    <div className="lnd-rel">
      <div className="lnd-rel__chapters" role="group" aria-label="Глава книги">
        {STAGES.map(({ chapter }, i) => (
          <button key={chapter} type="button" aria-pressed={i === active} onClick={() => setActive(i)}>
            Глава {chapter}
          </button>
        ))}
      </div>
      <div className="lnd-rel__pair">
        <p className="lnd-rel__hero"><span aria-hidden="true">ИВ</span>Иней Ворон</p>
        <div className="lnd-rel__line" data-secret={stage.isSecret} aria-hidden="true" />
        <p className="lnd-rel__hero"><span aria-hidden="true">ЛМ</span>Лето Маркис</p>
      </div>
      <div aria-live="polite">
        <dl className="lnd-rel__roles">
          <div><dt>Лето для Иней</dt><dd>{stage.fromSees}</dd></div>
          <div><dt>Иней для Лето</dt><dd>{stage.toSees}</dd></div>
        </dl>
        <p className="lnd-rel__note">{stage.isSecret && <b>Тайна. </b>}{stage.note}</p>
      </div>
    </div>
  );
}
