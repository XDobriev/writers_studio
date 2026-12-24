import type { Character } from './characters';
import type { CharacterRelationship } from './relationships';

type Point = { x: number; y: number };

/** `portrait` — узкий экран: окружение вытянуто по вертикали, иначе граф сжимается под ширину и подписи мельчают. */
export function getRelationshipLayout(characters: Character[], portrait = false) {
  const count = Math.max(0, characters.length - 1);
  const radiusX = portrait ? Math.max(190, count * 20) : Math.max(350, count * 34);
  const radiusY = portrait ? Math.max(330, count * 34) : Math.max(230, count * 24);
  const width = radiusX * 2 + 360;
  const height = radiusY * 2 + 240;
  // Единственный сосед встаёт сбоку от героя, на узком экране — под ним.
  const center = count !== 1 ? { x: width / 2, y: height / 2 - 10 }
    : portrait ? { x: width / 2, y: height * 0.3 } : { x: width * 0.34, y: height / 2 - 10 };
  const phase = count === 1 ? (portrait ? Math.PI / 2 : 0)
    : count === 2 ? (portrait ? -Math.PI / 2 : Math.PI)
    : -Math.PI / 2 + (count % 2 === 0 ? Math.PI / count : 0);
  const points = new Map(characters.map((c, i) => {
    const angle = phase + (i - 1) / Math.max(1, count) * Math.PI * 2;
    return [c.id, i === 0 ? center : { x: center.x + Math.cos(angle) * radiusX, y: center.y + Math.sin(angle) * radiusY }];
  }));
  return { width, height, center, points, radiusX, radiusY };
}

export function getRelationshipEdge(a: Point, b: Point, central: boolean, center: Point) {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  if (central) {
    const other = Math.hypot(a.x - center.x, a.y - center.y) > Math.hypot(b.x - center.x, b.y - center.y) ? a : b;
    const dx = other.x - center.x; const dy = other.y - center.y;
    const length = Math.hypot(dx, dy) || 1;
    const bend = dx < 0 ? -56 : 56;
    const control = { x: mid.x - dy / length * bend, y: mid.y + dx / length * bend };
    return { path: `M ${a.x} ${a.y} Q ${control.x} ${control.y} ${b.x} ${b.y}`,
      label: { x: (mid.x + control.x) / 2, y: (mid.y + control.y) / 2 } };
  }
  const dx = b.x - a.x; const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const distance = Math.hypot(mid.x - center.x, mid.y - center.y);
  const direction = distance > 0.001 ? { x: (mid.x - center.x) / distance, y: (mid.y - center.y) / distance } : { x: -dy / length, y: dx / length };
  const radius = Math.min(Math.hypot(a.x - center.x, a.y - center.y), Math.hypot(b.x - center.x, b.y - center.y));
  const target = Math.min(radius, Math.max(distance + 28, Math.min(radius * 0.92, 220), 110));
  const offset = (target - distance) * 2;
  const control = { x: mid.x + direction.x * offset, y: mid.y + direction.y * offset };
  return { path: `M ${a.x} ${a.y} Q ${control.x} ${control.y} ${b.x} ${b.y}`,
    label: { x: (mid.x + control.x) / 2, y: (mid.y + control.y) / 2 } };
}

/** Во сколько раз подписи увеличиваются на узком экране, не больше: дальше они налезают друг на друга. */
export const MAX_LABEL_BOOST = 1.6;

const MAX_CAPTION = 208;
/** Поля плашки; у секретной связи слева ещё замок. */
const captionPadding = (secret: boolean) => (secret ? 44 : 28);

/** Примерная ширина текста подписи (IBM Plex Sans, 13 px): «Ш» вдвое шире «г», поэтому одного числа букв мало. */
function captionTextWidth(text: string) {
  let width = 0;
  for (const char of text) {
    if (char.length > 1) width += 18; // эмодзи
    else if (/[ЖШЩЮЫФW\u2E80-\uFFFF]/.test(char)) width += 12.8;
    else if (/[жшщюфмыМmwM…—]/.test(char)) width += 10.5;
    else if (/[\s.,:;!()/ijltfrI-]/.test(char)) width += 4.5;
    else if (/\p{Lu}/u.test(char)) width += 9.2;
    else width += 7.4;
  }
  return width;
}

/** Ширина плашки подписи связи без увеличения. */
export function getEdgeLabelWidth(label: string, secret: boolean) {
  return Math.min(MAX_CAPTION, Math.max(100, captionTextWidth(label) + captionPadding(secret)));
}

/** Подпись, которая помещается в самую широкую плашку: лишнее заменяет «…». Полный текст — в подсказке. */
export function fitEdgeLabel(label: string, secret: boolean) {
  const room = MAX_CAPTION - captionPadding(secret);
  if (captionTextWidth(label) <= room) return label;
  const chars = [...label];
  while (chars.length && captionTextWidth(`${chars.join('').trimEnd()}…`) > room) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/**
 * Рамка графа (viewBox): все портреты с именами и все подписи связей в полном увеличении.
 * Подпись связи между двумя соседями стоит сбоку от героя и выходит за портреты.
 * По горизонтали рамка симметрична относительно окружения, чтобы картинка не съезжала.
 */
export function getRelationshipBox(points: Point[], center: Point, labels: (Point & { width: number })[] = []) {
  const xs = [center.x, ...points.map((p) => p.x)];
  const ys = [center.y, ...points.map((p) => p.y)];
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const midX = (minX + maxX) / 2;
  const halfHeight = 15 * MAX_LABEL_BOOST + 8;
  const half = Math.max(210, (maxX - minX) / 2 + 104, ...labels.map((l) => Math.abs(l.x - midX) + (l.width * MAX_LABEL_BOOST) / 2 + 8));
  const top = Math.min(minY - 96, ...labels.map((l) => l.y - halfHeight));
  const bottom = Math.max(minY - 96 + Math.max(360, maxY - minY + 216), ...labels.map((l) => l.y + halfHeight));
  return { x: midX - half, y: top, width: half * 2, height: bottom - top };
}

export function getRelationshipGraph(activeId: string, characters: Character[], relationships: CharacterRelationship[]) {
  const ids = new Set([activeId]);
  for (const rel of relationships) {
    if (rel.char_a_id === activeId) ids.add(rel.char_b_id);
    if (rel.char_b_id === activeId) ids.add(rel.char_a_id);
  }
  const visible = characters.filter((c) => ids.has(c.id)).sort((a, b) =>
    Number(b.id === activeId) - Number(a.id === activeId) || a.position - b.position || a.id.localeCompare(b.id));
  const visibleIds = new Set(visible.map((c) => c.id));
  return {
    characters: visible,
    relationships: relationships.filter((r) => visibleIds.has(r.char_a_id) && visibleIds.has(r.char_b_id)),
  };
}
