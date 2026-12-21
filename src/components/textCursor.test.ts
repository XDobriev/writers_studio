// Системный «I» Windows инвертирует фон и на части видеодрайверов выходит белым на белом листе,
// поэтому в тексте главы на Windows стоит свой непрозрачный курсор.
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { markWindows } from '../lib/theme';

const css = readFileSync('src/styles/design-system.css', 'utf8');
/** Значение cursor из правила, в списке селекторов которого есть ровно такой селектор. */
const cursorOf = (selector: string) => {
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(',').some((s) => s.trim() === selector)) continue;
    const cursor = body.match(/(?<![\w-])cursor:\s*([^;}]+)/);
    if (cursor) return cursor[1].trim();
  }
  return undefined;
};

afterEach(() => { document.documentElement.className = ''; });

describe('курсор в тексте главы', () => {
  it.each([
    '.ProseMirror',
    '.sheet-title',
    '.char-mention-subsequent',
    '.editor-stack .char-mention-first',
    '.focus-mode .char-mention-first',
  ])('%s берёт общий текстовый курсор', (selector) => {
    expect(cursorOf(selector)).toMatch(/^var\(--cursor-text\)/);
  });

  it('на Windows это свой рисунок с системным запасным вариантом, иначе системный «I»', () => {
    expect(css).toMatch(/:root\s*\{\s*--cursor-text: text;\s*\}/);
    expect(css).toMatch(/\.os-windows\s*\{\s*--cursor-text: url\("data:image\/svg\+xml,[^"]+"\) 12 12, text;/);
  });

  it('помечает только Windows', () => {
    markWindows('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
    expect(document.documentElement.classList.contains('os-windows')).toBe(false);
    markWindows('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    expect(document.documentElement.classList.contains('os-windows')).toBe(true);
  });
});
