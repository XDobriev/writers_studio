// Живой пример на лендинге и странице /svyazi-personazhey: отношения двух героев учебной книги меняются от главы к главе.
// Глава 3 — как в учебной книге (SAMPLE_RELATIONSHIPS), дальше — как в её пятой и шестой главах.
import { useState } from 'react';

const STAGES = [
  { chapter: 3, leto: 'Проводник', inei: 'Заказчица', note: 'Она наняла его в трактире на развилке.' },
  { chapter: 5, leto: 'Спутник', inei: 'Попутчица', note: 'Она скрывает от него приписку на третьей карте.', secret: true },
  { chapter: 6, leto: 'Единственный свидетель', inei: 'Попутчица', note: 'Кроме него, ворота Корны не помнит никто.' },
] as const;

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
        <div className="lnd-rel__line" data-secret={'secret' in stage || undefined} aria-hidden="true" />
        <p className="lnd-rel__hero"><span aria-hidden="true">ЛМ</span>Лето Маркис</p>
      </div>
      <div aria-live="polite">
        <dl className="lnd-rel__roles">
          <div><dt>Лето для Иней</dt><dd>{stage.leto}</dd></div>
          <div><dt>Иней для Лето</dt><dd>{stage.inei}</dd></div>
        </dl>
        <p className="lnd-rel__note">{'secret' in stage && <b>Тайна. </b>}{stage.note}</p>
      </div>
    </div>
  );
}
