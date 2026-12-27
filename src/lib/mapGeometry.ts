// Геометрия карты мира, общая для холста (WorldMap) и PNG-экспорта (mapExport):
// иначе картинка расходится с тем, что автор видит на экране.

/** Размер холста карты. */
export const CANVAS_W = 1600;
export const CANVAS_H = 900;

/** Подпись пина длиннее этого — обрезается многоточием. */
export const PIN_LABEL_MAX = 16;

// Знак изгиба реки — стабилен по id связи, не зависит от порядка клика при создании.
export function riverBowSign(id: string): 1 | -1 {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (h & 1) ? 1 : -1;
}

export interface ConnectionGeometry {
  /** SVG path `d`. */
  d: string;
  /** Середина линии (для реки — точка на кривой при t = 0.5). */
  midX: number;
  midY: number;
}

/** Путь связи в координатах холста. Реки — лёгкий изгиб через квадратичную Безье. */
export function connectionGeometry(
  conn: { id: string; style: string },
  x1: number, y1: number, x2: number, y2: number,
): ConnectionGeometry {
  const dx = x2 - x1, dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const bow = conn.style === 'river' ? Math.min(dist * 0.22, 60) * riverBowSign(conn.id) : 0;
  if (!bow) {
    return { d: `M${x1},${y1} L${x2},${y2}`, midX: (x1 + x2) / 2, midY: (y1 + y2) / 2 };
  }
  const cx = (x1 + x2) / 2 - (dy / dist) * bow;
  const cy = (y1 + y2) / 2 + (dx / dist) * bow;
  return {
    d: `M${x1},${y1} Q${cx},${cy} ${x2},${y2}`,
    midX: (x1 + 2 * cx + x2) / 4,
    midY: (y1 + 2 * cy + y2) / 4,
  };
}

export function pinLabel(name: string): string {
  return name.length > PIN_LABEL_MAX ? name.slice(0, PIN_LABEL_MAX - 1) + '…' : name;
}

// Средняя ширина буквы подписи в долях её размера: точные размеры текста до отрисовки взять неоткуда.
const LETTER_WIDTH = 0.58;
const halfWidth = (text: string, size: number) => (text.length * size * LETTER_WIDTH) / 2;

export interface MapLabel {
  text: string;
  /** Середина строки по горизонтали. */
  x: number;
  /** Базовая линия. */
  y: number;
  size: number;
}

/** Две подписи, выровненные по середине, ложатся друг на друга. */
export function labelsCollide(a: MapLabel, b: MapLabel): boolean {
  return Math.abs(a.x - b.x) < halfWidth(a.text, a.size) + halfWidth(b.text, b.size)
    && Math.abs(a.y - b.y) < Math.max(a.size, b.size);
}

/**
 * Масштаб и сдвиг, при которых все места вместе с названиями видны в поле width × height (px).
 * Крупнее 1:1 не увеличивает: иначе одно место заняло бы весь экран.
 */
export function fitPlaces(
  places: { x: number; y: number; name: string }[],
  width: number, height: number,
): { scale: number; x: number; y: number } | null {
  if (!places.length) return null;
  const xs = places.map((p) => p.x * CANVAS_W), ys = places.map((p) => p.y * CANVAS_H);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  // Запас на название по бокам и под точкой, на саму точку сверху; 8 px — отступ от края.
  const side = Math.max(...places.map((p) => halfWidth(pinLabel(p.name), 12))) + 8;
  const above = 16 + 8, below = 17 + 12 + 8;
  const scale = Math.max(0.15, Math.min(
    1,
    (width - 2 * side) / Math.max(right - left, 1),
    (height - above - below) / Math.max(bottom - top, 1),
  ));
  return {
    scale,
    x: width / 2 - ((left + right) / 2) * scale,
    y: (height + above - below) / 2 - ((top + bottom) / 2) * scale,
  };
}
