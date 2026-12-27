import type { MeasuredManuscript } from '../lib/manuscriptVolume';
import { SAMPLE_CHAPTERS } from './sampleChapters';

// Пример для калькулятора авторских листов. Текст глав — из учебной книги, объёмы показательные:
// отрывки короткие, а на примере должен быть виден целый роман. На странице это названо примером.

const VOLUMES: readonly (readonly [title: string, chars: number])[] = [
  ['Город, которого нет', 58_400],
  ['Письмо из Корны', 49_200],
  ['Трактир «Серая Цапля»', 61_700],
  ['Дорога вдоль Тихой', 44_900],
  ['Карты, которые лгут', 52_300],
  ['Снег и колокол', 45_500],
];

const CHARS_PER_WORD = 6.5;

/** Первое упоминание героя подчёркнуто, как в редакторе. */
function markNames(html: string): string {
  return [/Иней(?: Ворон)?/, /Лето(?: Маркис)?/, /Стен(?: Кальм)?/]
    .reduce((out, name) => out.replace(name, '<span class="asheet__name">$&</span>'), html);
}

const chapters = VOLUMES.map(([title, chars], i) => ({
  title,
  html: markNames(SAMPLE_CHAPTERS[i].content),
  chars,
  words: Math.round(chars / CHARS_PER_WORD),
}));

export const CALCULATOR_EXAMPLE: MeasuredManuscript = {
  title: 'Северный архив',
  needsPro: false,
  hasNotes: false,
  chapters,
  chars: chapters.reduce((sum, c) => sum + c.chars, 0),
  words: chapters.reduce((sum, c) => sum + c.words, 0),
};

/** Открыт пятой главой: к ней отношения героев уже изменились, и это видно без щелчков. */
export const EXAMPLE_START_CHAPTER = 4;

export interface ExampleHero {
  name: string;
  about: string;
  initials: string;
}

const INEI: ExampleHero = { name: 'Иней Ворон', about: 'Картограф ордена Тереи', initials: 'ИВ' };
const LETO: ExampleHero = { name: 'Лето Маркис', about: 'Наёмник, бывал в Корне', initials: 'ЛМ' };
const STEN: ExampleHero = { name: 'Стен Кальм', about: 'Хранитель архива', initials: 'СК' };

/** Герои по главам, в порядке глав примера. */
export const EXAMPLE_CAST: readonly (readonly ExampleHero[])[] = [
  [INEI], [INEI, STEN], [INEI, LETO], [INEI, LETO], [INEI, LETO, STEN], [INEI, LETO],
];

/** Кем Лето приходится Иней: с какой главы и что изменилось. */
export const EXAMPLE_HISTORY: readonly { chapter: number; label: string }[] = [
  { chapter: 3, label: 'проводник, которого она наняла' },
  { chapter: 5, label: 'спутник, от которого скрывает приписку' },
  { chapter: 6, label: 'единственный, кто помнит ворота Корны' },
];
