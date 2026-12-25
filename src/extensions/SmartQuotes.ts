import { Extension, InputRule } from '@tiptap/core';

// Перед открывающей кавычкой: начало абзаца или строки, пробел, скобка, «/», другая открывающая или тире после них.
const OPENS_AFTER = /(^|[\s([{/«„])[-–—]*$/;
// Тире вплотную к слову: оборванная реплика («Да я—"), если кавычка уже открыта, иначе начало цитаты.
const DASH_AFTER_WORD = /[-–—]$/;

const count = (text: string, char: string) => text.split(char).length - 1;

// Набранная `"` становится «ёлочкой», внутри незакрытых ёлочек — „лапкой“.
// Сторону и вложенность решает текст абзаца перед курсором. Backspace сразу после замены
// возвращает прямую кавычку; блоки кода TipTap пропускает сам.
export const SmartQuotes = Extension.create({
  name: 'smartQuotes',
  addInputRules() {
    return [
      new InputRule({
        find: /"$/,
        handler: ({ state, range }) => {
          const $from = state.doc.resolve(range.from);
          const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\n');
          const nested = count(before, '«') > count(before, '»');
          const quote = OPENS_AFTER.test(before) || (!nested && DASH_AFTER_WORD.test(before))
            ? nested ? '„' : '«'
            : count(before, '„') > count(before, '“') ? '“' : '»';
          state.tr.insertText(quote, range.from, range.to);
        },
      }),
    ];
  },
});
