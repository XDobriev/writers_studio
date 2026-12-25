import type { Location } from './locations';
import { useMentionHover } from './useMentionHover';

export interface LocationHoverState {
  location: Location;
  x: number;
  y: number;
}

/** Карточка места по наведению на подсвеченное название в тексте. */
export function useLocationHover(editorEl: HTMLElement | null, locations: Location[]) {
  const { shown, ...card } = useMentionHover(editorEl, locations, 'data-loc-id');
  const state: LocationHoverState | null = shown && { location: shown.item, x: shown.x, y: shown.y };
  return { shown: state, ...card };
}
