// Поля, где пишут развёрнуто: затирать их, не сохранив вариант с другого устройства, нельзя
// (foreignText.ts). Короткие поля (имя, название, тип) пишутся по правилу «кто последний».
export const LONG_TEXT_FIELDS = {
  characters: {
    quote: 'Цитата',
    appearance: 'Внешность',
    personality: 'Характер',
    interior_life: 'Внутренний мир',
    exterior_life: 'Внешнее поведение',
    gap: 'Разрыв',
    backstory: 'Предыстория',
    notes: 'Авторские заметки',
  },
  timeline_events: { description: 'Описание' },
  locations: { description: 'Описание' },
  notes: { text: 'Текст' },
  encyclopedia_articles: { body: 'Описание' },
} as const;

export type LongTextTable = keyof typeof LONG_TEXT_FIELDS;

/** Что поле показывало до правки: имя поля → текст. */
export type SeenText = Record<string, string>;

/** Склейка правок: точка отсчёта остаётся от более ранней, текст берётся из более поздней. */
export function mergeSeen(older: SeenText | undefined, newer: SeenText | undefined): SeenText | undefined {
  return older || newer ? { ...newer, ...older } : undefined;
}

/** Что было в строке в тех длинных полях, которые сейчас меняет патч. */
export function seenBefore(table: LongTextTable, row: object, patch: object): SeenText | undefined {
  const before = Object.entries(longTextOf(table, row)).filter(([field]) => field in patch);
  return before.length ? Object.fromEntries(before) : undefined;
}

/** Длинные поля из строки или патча. */
export function longTextOf(table: LongTextTable, source: object): SeenText {
  const out: SeenText = {};
  for (const field of Object.keys(LONG_TEXT_FIELDS[table])) {
    const value = (source as Record<string, unknown>)[field];
    if (typeof value === 'string') out[field] = value;
  }
  return out;
}
