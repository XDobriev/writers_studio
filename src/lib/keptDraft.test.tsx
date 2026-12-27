// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useKeptDraft } from './keptDraft';
import { clearOfflineStore } from './offlineStore';

const EMPTY = { text: '' };
const isBlank = (d: typeof EMPTY) => !d.text;

async function open(key: string) {
  let api!: ReturnType<typeof useKeptDraft<typeof EMPTY>>;
  function Harness() { api = useKeptDraft(key, EMPTY, isBlank); return null; }
  const root = createRoot(document.createElement('div'));
  await act(async () => { root.render(createElement(Harness)); });
  return { api: () => api, close: () => act(async () => { root.unmount(); }) };
}

it('недописанное переживает закрытие формы, но не выход из аккаунта', async () => {
  const first = await open('a');
  act(() => first.api().patch({ text: 'Недописано' }));
  await first.close();

  const again = await open('a');
  expect(again.api().draft.text).toBe('Недописано');
  await again.close();

  await clearOfflineStore();
  const other = await open('a');
  expect(other.api().draft.text).toBe('');
  await other.close();
});
