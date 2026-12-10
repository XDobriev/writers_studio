// @vitest-environment jsdom
// Точка отсчёта автосохранения берётся в момент, когда редактор получил текст: по ней
// отличают чужую правку от своей, даже если кэш под открытым редактором уже обновился.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/react';
import { RichEditor } from './RichEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; });

const render = (value: string, ready: boolean, onSeed: () => void, contentKey = 'c1') => act(async () => {
  root!.render(
    <RichEditor value={value} onChange={() => {}} contentKey={contentKey} contentReady={ready} onSeed={onSeed} />,
  );
});

describe('RichEditor: onSeed', () => {
  it('вызывается один раз, когда редактор получил готовый текст', async () => {
    const onSeed = vi.fn();
    root = createRoot(document.createElement('div'));

    await render('', false, onSeed);
    expect(onSeed).not.toHaveBeenCalled();

    await render('<p>с сервера</p>', true, onSeed);
    await vi.waitFor(() => expect(onSeed).toHaveBeenCalledTimes(1));

    await render('<p>кэш перечитали</p>', true, onSeed);
    expect(onSeed).toHaveBeenCalledTimes(1);
  });

  it('текст снова стал не готов (вставка сцены в эту главу): берёт новый и сообщает об этом', async () => {
    const onSeed = vi.fn();
    const host = document.createElement('div');
    root = createRoot(host);
    await render('<p>старый</p>', true, onSeed);
    await vi.waitFor(() => expect(onSeed).toHaveBeenCalledTimes(1));

    await render('<p>старый</p>', false, onSeed);
    await render('<p>старый</p><p>вставленная сцена</p>', true, onSeed);

    await vi.waitFor(() => expect(onSeed).toHaveBeenCalledTimes(2));
    expect(host.querySelector('.ProseMirror')?.textContent?.replace(/­/g, '')).toContain('вставленная сцена');
  });

  // Отмена не должна откатывать посев: иначе Ctrl+Z стирает вставленную сцену (её в
  // черновиках уже нет), а в только что открытой главе — весь текст, и автосейв это запишет.
  it.each<[string, [value: string, ready: boolean][]]>([
    ['после вставки сцены', [['<p>старый</p>', true], ['<p>старый</p>', false], ['<p>старый</p><p>вставленная сцена</p>', true]]],
    ['после загрузки главы', [['', false], ['<p>старый</p><p>вставленная сцена</p>', true]]],
  ])('отмена %s не меняет текст', async (_name, steps) => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    root = createRoot(document.createElement('div'));
    for (const [value, ready] of steps) {
      await act(async () => {
        root!.render(
          <RichEditor value={value} onChange={onChange} contentKey="c1" contentReady={ready} onEditor={(e) => { if (e) editor = e; }} />,
        );
      });
    }
    const text = () => editor!.getText().replace(/­/g, '');
    await vi.waitFor(() => expect(text()).toContain('вставленная сцена'));

    await act(async () => { editor!.commands.undo(); });

    expect(text()).toContain('вставленная сцена');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('набранное до и после вставки сцены: отмена до упора не трогает ни сцену, ни прежний текст', async () => {
    let editor: Editor | null = null;
    root = createRoot(document.createElement('div'));
    const show = (value: string, ready: boolean) => act(async () => {
      root!.render(
        <RichEditor value={value} onChange={() => {}} contentKey="c1" contentReady={ready} onEditor={(e) => { if (e) editor = e; }} />,
      );
    });
    const text = () => editor!.getText().replace(/­/g, '');
    const type = (s: string) => act(async () => {
      editor!.commands.insertContentAt(editor!.state.doc.content.size - 1, s);
    });

    await show('<p>старый</p>', true);
    await vi.waitFor(() => expect(text()).toContain('старый'));
    await type(' до');
    await show('<p>старый до</p>', false);
    await show('<p>старый до</p><p>вставленная сцена</p>', true);
    await vi.waitFor(() => expect(text()).toContain('вставленная сцена'));
    await type(' после');

    await act(async () => { while (editor!.can().undo()) editor!.commands.undo(); });

    expect(text()).toContain('старый до');
    expect(text()).toContain('вставленная сцена');
    expect(text()).not.toContain('после');
  });

  it('вызывается заново для другого документа', async () => {
    const onSeed = vi.fn();
    root = createRoot(document.createElement('div'));
    await render('<p>один</p>', true, onSeed, 'c1');
    await vi.waitFor(() => expect(onSeed).toHaveBeenCalledTimes(1));

    await render('<p>два</p>', true, onSeed, 'c2');
    await vi.waitFor(() => expect(onSeed).toHaveBeenCalledTimes(2));
  });
});
