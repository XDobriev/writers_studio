// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useTypedValue } from './useTypedValue';

// Поле показывает значение из кэша React Query, а кэш сообщает о правке отдельной задачей:
// до неё React возвращал в поле прежний текст, и следующая буква ложилась на него.
type Row = { id: string; title: string };
const KEY = ['rows'];

function Field({ id }: { id: string }) {
  const { data } = useQuery<Row[]>({ queryKey: KEY, queryFn: () => [], staleTime: Infinity });
  const value = data!.find((r) => r.id === id)!.title;
  const typed = useTypedValue(id, value, (title) => client.setQueryData<Row[]>(KEY, (prev) =>
    prev!.map((r) => (r.id === id ? { ...r, title } : r))));
  return <input value={typed.value} onChange={(e) => typed.onChange(e.target.value)} onBlur={typed.onBlur} />;
}

let client: QueryClient;
let root: Root;
let container: HTMLDivElement;
const input = () => container.querySelector('input')!;
const settle = () => act(() => new Promise<void>((r) => { setTimeout(r, 5); }));
const show = (id: string) => act(() => root.render(<QueryClientProvider client={client}><Field id={id} /></QueryClientProvider>));
/** Как браузер: значение меняется в поле, затем приходит событие. */
const type = (value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
  input().dispatchEvent(new Event('input', { bubbles: true }));
};

describe('useTypedValue', () => {
  beforeEach(() => {
    client = new QueryClient();
    client.setQueryData<Row[]>(KEY, [{ id: 'a', title: 'Ночь' }, { id: 'b', title: 'День' }]);
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('буква остаётся в поле сразу, до сообщения кэша', async () => {
    await show('a');
    input().focus();
    act(() => type('Ночь у'));
    expect(input().value).toBe('Ночь у');
    act(() => type(`${input().value} моря`));
    await settle();
    expect(input().value).toBe('Ночь у моря');
    expect(client.getQueryData<Row[]>(KEY)![0].title).toBe('Ночь у моря');
  });

  it('пока автор в поле, чужое значение набранное не вытесняет, после ухода показано значение из кэша', async () => {
    await show('a');
    input().focus();
    act(() => type('Ночь у моря'));
    act(() => { client.setQueryData<Row[]>(KEY, [{ id: 'a', title: 'С сервера' }, { id: 'b', title: 'День' }]); });
    await settle();
    expect(input().value).toBe('Ночь у моря');
    act(() => input().blur());
    expect(input().value).toBe('С сервера');
  });

  it('в другой записи набранное для прежней не показывается', async () => {
    await show('a');
    input().focus();
    act(() => type('Ночь у моря'));
    await show('b');
    expect(input().value).toBe('День');
  });
});
