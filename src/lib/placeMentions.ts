import { createContext } from 'react';
import type { Location } from './locations';

/**
 * Места карты книги для подсветки названий в тексте. Идёт контекстом, а не пропсами: редактор
 * глав лежит в нескольких обёртках (глава, черновик, сцена), и передавать список через каждую незачем.
 * Пустой список (по умолчанию, демо, Focus, Split) — подсветки мест нет.
 */
export const PlaceMentionsContext = createContext<Location[]>([]);
