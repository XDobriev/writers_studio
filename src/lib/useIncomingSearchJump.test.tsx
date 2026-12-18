// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useIncomingSearchJump } from './useIncomingSearchJump';
import { SEARCH_JUMP_STATE, type SearchJump } from './searchJump';

const jump: SearchJump = { kind: 'chapter', id: 'c2', query: 'кот', index: 0, before: '', match: 'кот', after: '', nonce: 7 };

let root: Root;
let result: ReturnType<typeof useIncomingSearchJump>;
let navigate: NavigateFunction;
let state: unknown;

function Probe() {
  result = useIncomingSearchJump();
  navigate = useNavigate();
  state = useLocation().state;
  return null;
}

beforeEach(() => {
  root = createRoot(document.createElement('div'));
  act(() => root.render(
    <MemoryRouter initialEntries={[{ pathname: '/books/b/editor', search: '?chapter=c2', state: { [SEARCH_JUMP_STATE]: jump } }]}>
      <Probe />
    </MemoryRouter>,
  ));
});
afterEach(() => act(() => root.unmount()));

describe('useIncomingSearchJump', () => {
  it('забирает переход из истории, чтобы перезагрузка его не повторяла', () => {
    expect(result.value.jump).toEqual(jump);
    expect(state).toBeNull();
  });

  it('после выполнения перехода его нет; «не нашлось» — сообщает', () => {
    act(() => result.value.done(false));
    expect(result.value.jump).toBeNull();
    expect(result.missed).toBe(true);
    act(() => result.dismissMissed());
    expect(result.missed).toBe(false);
  });

  it('сообщение не переезжает в другую главу', () => {
    act(() => result.value.done(false));
    act(() => { navigate('/books/b/editor?chapter=c3'); });
    expect(result.missed).toBe(false);
  });

  it('ушли в другую главу, не дождавшись, — переход отменён и не всплывёт по возвращении', () => {
    act(() => { navigate('/books/b/editor?chapter=c3'); });
    expect(result.value.jump).toBeNull();
    act(() => { navigate('/books/b/editor?chapter=c2'); });
    expect(result.value.jump).toBeNull();
  });

  it('новый переход с той же страницы принимается', () => {
    act(() => result.value.done(true));
    act(() => { navigate('/books/b/editor?draft=d1', { state: { [SEARCH_JUMP_STATE]: { ...jump, kind: 'draft', id: 'd1', nonce: 8 } } }); });
    expect(result.value.jump?.id).toBe('d1');
  });
});
