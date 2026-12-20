// Разбор HTML схлопывает обычные пробелы: отступ и двойной пробел пропадали при повторном открытии
// главы (B-59). Поэтому повторные пробелы сохраняются неразрывными. Только то, что набрано в
// редакторе: вёрстка импорта схлопывается при открытии и сюда уже одиночными пробелами.

import type { Transform } from '@tiptap/pm/transform';

/** Тег целиком (в значении атрибута может быть `>`) или кусок текста между тегами. */
const TOKEN = /<(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/g;
/** Теги, на которых кончается строка текста. */
const LINE_BREAK = /^<\/?(?:p|h[1-6]|li|ul|ol|blockquote|div|pre|br|hr|img)\b/i;
const NBSP = '\u00A0';

/** Два пробела подряд, в том числе по разные стороны тега. */
const HAS_RUN = /(?: |&nbsp;)(?:<[^>]*>)*(?: |&nbsp;)/;

/** Повторные пробелы — снова обычными: для выгрузки простым текстом. Одиночный неразрывный поставил автор. */
export function plainSpaces(text: string): string {
  return text.replace(/[ \u00A0]{2,}/g, (run) => ' '.repeat(run.length));
}

/**
 * Обратное keepSpaces для открытого в редакторе текста: повторные пробелы там обычные, как при наборе.
 * Иначе после удаления одного из пары оставшийся неразрывный навсегда склеивал два слова.
 * Замена один к одному, позиции не меняются. Пробелы в хвосте строки keepSpaces не кодирует — их не трогаем.
 */
export function loosenSpaces<T extends Transform>(tr: T): T {
  tr.doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    // Переносы строки и картинки занимают по одной позиции, как и знак текста.
    const text = node.textBetween(0, node.content.size, undefined, '\n');
    for (const run of text.matchAll(/[ \u00A0]{2,}/g)) {
      const end = run.index + run[0].length;
      if (end === text.length || text[end] === '\n') continue;
      for (let i = run.index; i < end; i++) {
        if (text[i] !== NBSP) continue;
        const at = pos + 1 + i;
        tr.replaceWith(at, at + 1, node.type.schema.text(' ', tr.doc.nodeAt(at)!.marks));
      }
    }
    return false;
  });
  return tr;
}

export function keepSpaces(html: string): string {
  // Функция вызывается на каждую клавишу: главу без таких пробелов не разбираем.
  if (!HAS_RUN.test(html)) return html;

  const tokens: string[] = html.match(TOKEN) ?? [];
  let line: number[] = [];
  let inPre = false;

  // Строка собирается из всех своих кусков: пробелы бывают по разные стороны жирного слова.
  const flush = () => {
    const parts = line.map((i) => tokens[i].replace(/&nbsp;/g, NBSP));
    const text = parts.join('');
    // Замена один к одному: длины кусков не меняются.
    const result = text.replace(/[ \u00A0]{2,}/g, (run, start: number) => {
      // Хвост строки не виден, а неразрывный там склеил бы его со следующим словом.
      if (start + run.length === text.length) return run;
      // Отступ — целиком неразрывный; в середине последний пробел остаётся местом переноса строки.
      return start === 0 ? NBSP.repeat(run.length) : run.replace(/ (?= )/g, NBSP);
    });
    let offset = 0;
    line.forEach((tokenIndex, n) => {
      tokens[tokenIndex] = result.slice(offset, offset + parts[n].length).replace(/\u00A0/g, '&nbsp;');
      offset += parts[n].length;
    });
    line = [];
  };

  tokens.forEach((token, i) => {
    if (!token.startsWith('<')) {
      if (!inPre) line.push(i);
      return;
    }
    if (LINE_BREAK.test(token)) flush();
    if (/^<pre\b/i.test(token)) inPre = true;
    else if (/^<\/pre\b/i.test(token)) inPre = false;
  });
  flush();

  return tokens.join('');
}
