// Живая доска глав на лендинге: карточки учебной книги переставляются по-настоящему.
// Перетаскивание (dnd-kit) грузится, когда доска близко к экрану; до этого стоят такие же карточки.
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { NOVEL } from '../data/sample';
import { SAMPLE_CHAPTERS } from '../data/sampleChapters';
import { LandingBoardCard, type BoardChapter } from './LandingBoardCard';
import type { LiveCardsProps } from './LandingBoardLive';

const CHAPTERS: BoardChapter[] = NOVEL.chapters.slice(0, 6).map((c, i) => ({
  id: String(c.num),
  title: c.title,
  synopsis: SAMPLE_CHAPTERS[i].synopsis,
}));

export function LandingBoard() {
  const [chapters, setChapters] = useState(CHAPTERS);
  const [movedId, setMovedId] = useState<string | null>(null);
  const [LiveCards, setLiveCards] = useState<ComponentType<LiveCardsProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    // Без lazy: не загрузилось перетаскивание — остаются обычные карточки, а не экран ошибки вместо лендинга.
    const load = () => {
      import('./LandingBoardLive').then((m) => setLiveCards(() => m.default), () => setFailed(true));
    };
    if (typeof IntersectionObserver === 'undefined') { load(); return; }
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { load(); io.disconnect(); }
    }, { rootMargin: '500px' });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);

  const still = chapters.map((c, i) => <li key={c.id}><LandingBoardCard chapter={c} number={i + 1} /></li>);
  const moved = chapters.findIndex((c) => c.id === movedId);
  const changed = chapters.some((c, i) => c.id !== CHAPTERS[i].id);

  return (
    <div className="lnd-board" ref={box}>
      <ol className="lnd-board__cards">
        {LiveCards
          ? <LiveCards chapters={chapters} onMove={(next, id) => { setChapters(next); setMovedId(id); }} />
          : still}
      </ol>
      <div className="lnd-board__foot">
        <p ref={result} tabIndex={-1}>
          {changed && moved >= 0
            ? <>«{chapters[moved].title}» теперь глава {moved + 1}</>
            : !failed && <><span className="lnd-board__mouse">Перетащите любую карточку</span><span className="lnd-board__touch">Удержите карточку и перетащите</span></>}
        </p>
        {changed && (
          <button type="button" onClick={() => { setChapters(CHAPTERS); setMovedId(null); result.current?.focus({ preventScroll: true }); }}>
            Вернуть порядок
          </button>
        )}
      </div>
    </div>
  );
}
