import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Окно калькулятора (author-sheet.css) общее для публичных страниц. В сборке этот файл может встать
// после стилей страницы, и правило с одним классом (`.hq__desk`) проигрывает `.asheet__desk`:
// так лист анкеты сжался на боевом сайте. Перекрывать общий вид можно только с большей специфичностью.

const files = (dir: string, ext: string) =>
  readdirSync(join('src', dir)).filter((f) => f.endsWith(ext) && !f.includes('.test.')).map((f) => join('src', dir, f));

/** Свои классы, стоящие на одном элементе с классом общего окна. */
const shared = new Set(
  [...files('components', '.tsx'), ...files('pages', '.tsx')].flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/className="([^"]*\basheet__[^"]*)"/g)]
      .flatMap(([, names]) => names.split(/\s+/))
      .filter((name) => name.includes('__') && !name.startsWith('asheet'))),
);

const selectors = files('styles', '.css')
  .filter((file) => !file.endsWith('author-sheet.css'))
  .flatMap((file) => [...readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)]
    .flatMap(([, list]) => list.split(',').map((s) => s.trim())));

describe('стили поверх общего окна', () => {
  it('находит общие элементы', () => {
    expect([...shared]).toEqual(expect.arrayContaining(['hq__desk', 'hq__paper', 'ngen__bar']));
  });

  it('не зависят от порядка файлов в сборке', () => {
    // `.класс` и `.класс p`: столько же веса, сколько у правила общего окна.
    // Подписи в `.hq__bar` общее окно не трогает: у него есть только `.asheet__field label`.
    const weak = selectors.filter((s) => [...shared].some((name) => new RegExp(`^\\.${name}( [a-z]+)?$`).test(s)));
    expect(weak.filter((s) => s !== '.hq__bar label')).toEqual([]);
  });
});
