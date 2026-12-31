import { TYPE_COLORS, TYPE_LABELS, type TimelineEvent } from '../lib/timeline';
import { eventLinksLabel, type Named } from './EventLinks';
import type { ChapterMeta } from '../lib/chapters';

/** «07 · Осада» — как в выпадающем списке глав карточки; null, если глава не привязана или удалена. */
export function chapterLabel(chapterId: string | null, chapters: ChapterMeta[]): string | null {
  if (!chapterId) return null;
  const i = chapters.findIndex((ch) => ch.id === chapterId);
  if (i < 0) return null;
  return `${String(i + 1).padStart(2, '0')} · ${chapters[i].title}`;
}

/**
 * Компактная карточка события для списка на телефоне: только чтение.
 * Правка — в EventDetailPanel, куда ведёт тап. На десктопе список остаётся из TimelineEventCard.
 */
export function TimelineEventSummary({
  event,
  chapters,
  people,
  places,
  onOpen,
}: {
  event: TimelineEvent;
  chapters: ChapterMeta[];
  people: readonly Named[];
  places: readonly Named[];
  onOpen: () => void;
}) {
  const color = TYPE_COLORS[event.type];
  const chapter = chapterLabel(event.chapter_id, chapters);
  const meta = [event.era.trim(), TYPE_LABELS[event.type]].filter(Boolean).join(' · ');
  const links = eventLinksLabel(event, people, places);
  const title = event.title.trim();
  const description = event.description.trim();

  return (
    <div className="tl-summary-wrap">
      <span className="tl-summary-dot" style={{ background: color }} aria-hidden="true" />
      <button
        type="button"
        className="tl-summary"
        data-focus-id={event.id}
        style={{ borderTopColor: color }}
        aria-haspopup="dialog"
        onClick={onOpen}
      >
        <span className="tl-summary__meta">{meta}</span>
        <span className={'tl-summary__title' + (title ? '' : ' tl-summary__title--empty')}>
          {title || 'Без названия'}
        </span>
        {description && <span className="tl-summary__desc">{description}</span>}
        {links && <span className="tl-summary__chapter">{links}</span>}
        {chapter && <span className="tl-summary__chapter">{chapter}</span>}
      </button>
    </div>
  );
}
