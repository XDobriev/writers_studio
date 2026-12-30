// Без touch-action: none браузер через несколько пикселей забирает жест себе (pointercancel):
// на телефоне карту нельзя было сдвинуть пальцем, а метку — перетащить.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { WorldMap } from './WorldMap';

vi.mock('../lib/supabase', () => ({ supabase: {} }));
vi.mock('../lib/useResponsive', () => ({ useResponsive: () => ({ isMobile: true, isTablet: true }) }));

it.each([['рабочая карта', false], ['карта в демо', true]])('%s: касания холста обрабатывает она сама, а не браузер', (_, readOnly) => {
  const noop = () => {};
  const html = renderToStaticMarkup(createElement(WorldMap, {
    locations: [], connections: [], bgUrl: null, mode: 'pan', readOnly,
    onUpdate: noop, onCreate: noop, onDelete: noop, onCreateConnection: async () => undefined,
    onDeleteConnection: noop, onUpdateConnection: noop, stamps: [], onCreateStamp: noop, onUpdateStamp: noop, onDeleteStamp: noop,
  }));
  // Холст — ближайший родитель SVG.
  expect(html).toMatch(/<div [^>]*style="[^"]*touch-action:none[^"]*"[^>]*><svg/);
});
