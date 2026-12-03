// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RichEditor, type Editor } from './RichEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; });

async function mount(value: string, onChange: (html: string) => void = () => {}): Promise<Editor> {
  const ref: { editor: Editor | null } = { editor: null };
  root = createRoot(document.createElement('div'));
  await act(async () => {
    root!.render(<RichEditor value={value} onChange={onChange} contentKey="c1" onEditor={(e) => { ref.editor = e; }} />);
  });
  await vi.waitFor(() => expect(ref.editor).not.toBeNull());
  return ref.editor!;
}

describe('RichEditor: мягкие переносы не живут в документе', () => {
  it('вычищает U+00AD из загруженного текста', async () => {
    const editor = await mount('<p>пе­ре­нос</p>');
    expect(editor.state.doc.textContent).toBe('перенос');
  });

  it('не отдаёт U+00AD в onChange', async () => {
    const onChange = vi.fn();
    const editor = await mount('<p></p>', onChange);
    act(() => { editor.view.dispatch(editor.state.tr.insertText('сло­во', 1)); });
    expect(onChange).toHaveBeenLastCalledWith('<p>слово</p>');
  });
});
