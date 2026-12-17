import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';

const selectedImage = (editor: Editor) => {
  const { selection } = editor.state;
  return selection instanceof NodeSelection && selection.node.type.name === 'image'
    ? { pos: selection.from, alt: String(selection.node.attrs.alt ?? '') }
    : null;
};

/** Поле описания выбранной картинки главы: его читает программа чтения с экрана и получает экспорт. */
export function ImageAltField({ editor }: { editor: Editor }) {
  const [image, setImage] = useState(() => selectedImage(editor));

  useEffect(() => {
    const sync = () => setImage(selectedImage(editor));
    sync();
    editor.on('transaction', sync);
    return () => { editor.off('transaction', sync); };
  }, [editor]);

  if (!image) return null;

  return (
    <label className="image-alt">
      <span>Описание картинки</span>
      <input
        type="text"
        value={image.alt}
        maxLength={300}
        placeholder="Что на ней изображено"
        // Атрибут меняется на месте: картинка остаётся выбранной, поле не пропадает.
        onChange={(e) => editor.view.dispatch(editor.state.tr.setNodeAttribute(image.pos, 'alt', e.target.value))}
      />
    </label>
  );
}
