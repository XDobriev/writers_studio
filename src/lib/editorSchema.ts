// Расширения, задающие схему документа главы. Общие для редактора и поиска по книге:
// разобранный в поиске HTML обязан совпадать с тем, что увидит редактор.
import StarterKit from '@tiptap/starter-kit';
import { BulletList } from '@tiptap/extension-bullet-list';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Underline } from '@tiptap/extension-underline';
import { TextStyle, Color } from '@tiptap/extension-text-style';
import { Highlight } from '@tiptap/extension-highlight';
import { Link } from '@tiptap/extension-link';
import { TextAlign } from '@tiptap/extension-text-align';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import { Subscript } from '@tiptap/extension-subscript';
import { Superscript } from '@tiptap/extension-superscript';
import { Image } from '@tiptap/extension-image';

// BulletList без InputRule: `- ` в начале строки не создаёт список.
// Явное создание через тулбар и горячие клавиши остаётся рабочим.
const BulletListNoAutoFormat = BulletList.extend({
  addInputRules() { return []; },
});

// HardBreak без перехвата Mod-Enter: Shift-Enter вставляет <br>,
// а Mod-Enter свободно всплывает наверх для создания новой главы.
const HardBreakNoModEnter = HardBreak.extend({
  addKeyboardShortcuts() {
    return {
      'Shift-Enter': () => this.editor.commands.setHardBreak(),
    };
  },
});

export function editorSchemaExtensions() {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: false, underline: false, bulletList: false, hardBreak: false }),
    BulletListNoAutoFormat,
    HardBreakNoModEnter,
    Underline,
    TextStyle,
    Color.configure({ types: ['textStyle'] }),
    Highlight.configure({ multicolor: true }),
    Link.configure({
      openOnClick: false,
      autolink: true,
      HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
    }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Subscript,
    Superscript,
    Image.configure({ allowBase64: false }),
  ];
}
