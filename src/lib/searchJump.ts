import { createContext } from 'react';
import type { HitTarget } from './bookSearch';

/** Поле `location.state`, в котором окно поиска передаёт переход редактору (не в URL: залипнет). */
export const SEARCH_JUMP_STATE = 'bookSearch';

export type SearchJump = HitTarget & {
  kind: 'chapter' | 'draft';
  /** Глава или сцена. */
  id: string;
  query: string;
  /** Повторный переход к тому же месту — новый переход. */
  nonce: number;
};

export interface SearchJumpValue {
  jump: SearchJump | null;
  /** Переход выполнен; `false` — фрагмента в тексте уже нет. */
  done: (found: boolean) => void;
}

export const SearchJumpContext = createContext<SearchJumpValue | null>(null);
