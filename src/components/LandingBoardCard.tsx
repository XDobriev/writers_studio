// Вид карточки главы на доске лендинга: один и тот же до загрузки перетаскивания и после.
import type { HTMLAttributes, Ref } from 'react';

export interface BoardChapter { id: string; title: string; synopsis: string }

export function LandingBoardCard({ chapter, number, handleRef, ...rest }: {
  chapter: BoardChapter;
  number: number;
  handleRef?: Ref<HTMLDivElement>;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className="lnd-board__card" ref={handleRef} {...rest}>
      <span className="lnd-board__num">Гл. {String(number).padStart(2, '0')}</span>
      <span className="lnd-board__title">{chapter.title}</span>
      <span className="lnd-board__text">{chapter.synopsis}</span>
    </div>
  );
}
