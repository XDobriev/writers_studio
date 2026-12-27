// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ChangeEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { useManuscriptFile } from './useManuscriptFile';

type Book = { name: string; release: () => void };
const reads: { name: string; done: (book: Book) => void }[] = [];
const source = {
  accept: '.docx',
  read: (file: File) => new Promise<Book>((done) => { reads.push({ name: file.name, done }); }),
};
const noop = () => {};

let hook: ReturnType<typeof useManuscriptFile<Book>>;
let root: Root;
function Harness() {
  hook = useManuscriptFile(source, noop, noop);
  return null;
}
const pick = (name: string) => act(() => {
  hook.inputProps.onChange({ target: { files: [new File(['x'], name)], value: '' } } as unknown as ChangeEvent<HTMLInputElement>);
});
const finish = async (i: number) => {
  const release = vi.fn();
  await act(async () => { reads[i].done({ name: reads[i].name, release }); });
  return release;
};

beforeEach(() => {
  reads.length = 0;
  root = createRoot(document.createElement('div'));
  act(() => root.render(<MemoryRouter><Harness /></MemoryRouter>));
});
afterEach(() => act(() => root.unmount()));

describe('рукопись, которую уже не ждут, отпускает картинки', () => {
  it('выбрали второй файл, пока читался первый', async () => {
    pick('первый.docx');
    pick('второй.docx');
    const second = await finish(1);
    const first = await finish(0);
    expect(hook.opened?.book.name).toBe('второй.docx');
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('ушли со страницы во время чтения', async () => {
    pick('первый.docx');
    act(() => root.unmount());
    expect(await finish(0)).toHaveBeenCalledTimes(1);
    root = createRoot(document.createElement('div'));
  });
});
