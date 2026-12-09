// @vitest-environment jsdom
// Точка отсчёта автосохранения берётся в момент, когда редактор получил текст: по ней
// отличают чужую правку от своей, даже если кэш под открытым редактором уже обновился.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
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

  it('вызывается заново для другого документа', async () => {
    const onSeed = vi.fn();
    root = createRoot(document.createElement('div'));
    await render('<p>один</p>', true, onSeed, 'c1');
    await vi.waitFor(() => expect(onSeed).toHaveBeenCalledTimes(1));

    await render('<p>два</p>', true, onSeed, 'c2');
    await vi.waitFor(() => expect(onSeed).toHaveBeenCalledTimes(2));
  });
});
