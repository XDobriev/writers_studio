import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHARACTER_COLORS, FILL_SHARE, INK_SHARE } from '../lib/pov';

// Подпись типа заметки («Идея», «Вопрос»…) лежит на подложке того же цвета: в светлой теме жёлтый
// из тёмной давал контраст 1.4 при норме WCAG AA 4.5.
const css = readFileSync(resolve(__dirname, 'design-system.css'), 'utf8');
const lightBlocks = [...css.matchAll(/^\[data-theme="light"\] \{[^}]*\}/gm)].map((m) => m[0]).join('\n');
const themes = { тёмная: css.slice(css.indexOf(':root')), светлая: lightBlocks };

type Lab = [number, number, number];
const token = (block: string, name: string): Lab => {
  const found = new RegExp(`--${name}:\\s*oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`).exec(block);
  if (!found) throw new Error(`нет цвета --${name}`);
  const [l, c, h] = found.slice(1).map(Number);
  return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
};
/** Линейный sRGB. */
const rgb = ([l, a, b]: Lab): Lab => {
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ].map((v) => Math.min(1, Math.max(0, v))) as Lab;
};
const luminance = ([r, g, b]: Lab) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (x: Lab, y: Lab) => {
  const [hi, lo] = [luminance(rgb(x)), luminance(rgb(y))].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
};
const mix = (top: Lab, base: Lab, share: number) => top.map((v, i) => v * share + base[i] * (1 - share)) as Lab;

// Цвета героев: подпись рассказчика на подложке 14 % и белый инициал на кружке (доли — из src/lib/pov.ts).
describe.each(Object.entries(themes))('цвета героев, %s тема', (_theme, block) => {
  it.each([0, 1, 2, 3, 4])('цвет %i: имя и инициал читаются', (i) => {
    const color = token(block, `character-color-${i}`);
    const ink = token(block, 'ink');
    for (const surface of ['bg', 'surface', 'surface-2']) {
      expect(contrast(mix(color, ink, INK_SHARE), mix(color, token(block, surface), 0.14))).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast([0.98, 0, 0], mix(color, [0, 0, 0], FILL_SHARE))).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each(Object.entries(themes))('подписи типов заметок, %s тема', (_theme, block) => {
  it.each(['idea', 'question', 'todo', 'important'])('%s читается на своей подложке', (kind) => {
    const ink = token(block, `note-${kind}`);
    const surface = token(block, 'surface');
    // Карточка заметки (6 % + плашка 14 %) и карточка в правой панели редактора (15 %).
    expect(contrast(ink, mix(ink, mix(ink, surface, 0.06), 0.14))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, mix(ink, surface, 0.15))).toBeGreaterThanOrEqual(4.5);
    // Окно заметки: лист темнее карточки.
    expect(contrast(ink, mix(ink, mix(ink, token(block, 'bg'), 0.05), 0.14))).toBeGreaterThanOrEqual(4.5);
  });
});

it.each(Object.entries(themes))('открытая кнопка в строке редактора («Aa») читается под курсором, %s тема', (_theme, block) => {
  const share = Number(/\.status-icon-btn:hover \{ background: color-mix\(in oklch, var\(--ink\) (\d+)%/.exec(css)![1]) / 100;
  expect(contrast(token(block, 'accent'), mix(token(block, 'ink'), token(block, 'bg-deep'), share))).toBeGreaterThanOrEqual(4.5);
});

it('цвета героев берутся из переменных темы, а не зашиты числами', () => {
  expect(CHARACTER_COLORS).toEqual([0, 1, 2, 3, 4].map((i) => `var(--character-color-${i})`));
});

// Белый на --accent в тёмной теме давал 3.14, а --ink-4 на --surface-2 — 3.88.
describe('выбранный жанр и подписи на светлеющих плашках', () => {
  it('белый текст читается на --accent-deep, и жанр залит именно им', () => {
    expect(contrast([0.98, 0, 0], token(themes.тёмная, 'accent-deep'))).toBeGreaterThanOrEqual(4.5);
    const picker = readFileSync(resolve(__dirname, '../components/GenrePicker.tsx'), 'utf8');
    expect(picker).toContain("background: active ? 'var(--accent-deep)'");
  });

  it.each(Object.entries(themes))('--ink-3 читается на --surface-2, %s тема', (_theme, block) => {
    expect(contrast(token(block, 'ink-3'), token(block, 'surface-2'))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['WorldMap', 'MapStyleModal'])('%s: на --surface-2 нет подписей цвета --ink-4', (name) => {
    const code = readFileSync(resolve(__dirname, `../components/${name}.tsx`), 'utf8');
    expect(code).not.toMatch(/color: 'var\(--ink-4\)', background: 'var\(--surface-2\)'/);
    expect(code).not.toMatch(/--ink-4\)', marginTop: 1/);
  });
});
