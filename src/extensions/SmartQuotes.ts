import { Extension, InputRule } from '@tiptap/core';

// Перед открывающей кавычкой: начало абзаца или строки, пробел, скобка, тире, «/» или другая открывающая.
const OPENS_AFTER = /(^|[\s([{\-–—/«„])$/;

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
          const quote = OPENS_AFTER.test(before)
            ? count(before, '«') > count(before, '»') ? '„' : '«'
            : count(before, '„') > count(before, '“') ? '“' : '»';
          state.tr.insertText(quote, range.from, range.to);
        },
      }),
    ];
  },
});
