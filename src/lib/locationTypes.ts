// Типы мест отдельно от locations.ts: публичным страницам не нужен репозиторий с Supabase.
export type LocationType = 'city' | 'village' | 'forest' | 'sea' | 'castle' | 'other';

export const TYPE_LABELS: Record<LocationType, string> = {
  city: 'Город',
  village: 'Поселение',
  forest: 'Лес',
  sea: 'Море',
  castle: 'Замок',
  other: 'Другое',
};
