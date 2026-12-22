// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useEditorLayout } from './useEditorLayout';

// B-17: на планшете режим «Студия» не показывал правую панель вовсе.
function setWidth(width: number) {
  window.matchMedia = ((query: string) => {
    const [, kind, px] = query.match(/\((max|min)-width: (\d+)px\)/) ?? [];
    const matches = kind === 'max' ? width <= Number(px) : width >= Number(px);
    return { matches, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
}

let root: Root | null = null;
function layout(width: number, mode: Parameters<typeof useEditorLayout>[0]) {
  setWidth(width);
  let out!: ReturnType<typeof useEditorLayout>;
  const Probe = () => { out = useEditorLayout(mode); return null; };
  root = createRoot(document.createElement('div'));
  act(() => root!.render(createElement(Probe)));
  return out;
}
afterEach(() => { act(() => root?.unmount()); root = null; });

describe('правая панель в режиме «Студия»', () => {
  it.each([1280, 1366, 1440])('на широком экране (%i px) стоит в ряду', (width) => {
    expect(layout(width, 'studio')).toMatchObject({ showRight: true, rightAsDrawer: false, cols: '260px 1fr 320px', sheetWidth: 680 });
  });

  // Порог — компромисс (B-27): на 1280 px (Full HD при масштабе 150 %) панель остаётся в ряду,
  // а листу вместо 680 px достаётся 1280 − 260 − 320 − 64 − 16 (скроллбар) = 620 px.
  it.each([768, 900, 1023, 1199, 1200, 1279])('уже 1280 px (%i px) открывается выезжающей панелью', (width) => {
    expect(layout(width, 'studio')).toMatchObject({ showRight: false, rightAsDrawer: true, cols: '260px 1fr' });
  });

  it('на телефоне свои панели: у них нет и этого признака', () => {
    expect(layout(390, 'studio')).toMatchObject({ showRight: false, rightAsDrawer: false });
  });

  it.each(['left', 'page'] as const)('режим «%s» правой панели не обещал', (mode) => {
    expect(layout(1000, mode).rightAsDrawer).toBe(false);
  });

  it('«Заметки» на планшете показывает панель в ряду', () => {
    expect(layout(1000, 'right')).toMatchObject({ showRight: true, rightAsDrawer: false });
  });
});
