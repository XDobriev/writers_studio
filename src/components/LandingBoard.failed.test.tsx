// @vitest-environment jsdom
// Перетаскивание не загрузилось (сеть, вкладка открыта до деплоя): лендинг остаётся на месте.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

vi.mock('./LandingBoardLive', () => { throw new Error('Failed to fetch dynamically imported module'); });

import { LandingBoard } from './LandingBoard';

it('без перетаскивания карточки видны, а перетащить их страница не предлагает', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => { root.render(createElement(LandingBoard)); });
  await vi.waitFor(() => expect(host.textContent).not.toContain('Перетащите'));
  expect(host.querySelectorAll('.lnd-board__card')).toHaveLength(6);
  act(() => root.unmount());
});
