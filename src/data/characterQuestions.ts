import type { HeroField } from '../lib/characterSheet';
import { SAMPLE_CHARACTERS } from './sampleCharacters';

export interface CharacterQuestion {
  id: HeroField;
  /** Есть и в краткой анкете. */
  short: boolean;
  label: string;
  question: string;
  more: readonly string[];
  /** Ответ Иней Ворон из учебной книги. */
  example: string;
}

const INEI = SAMPLE_CHARACTERS[0];
export const EXAMPLE_NAME = INEI.name;
export const EXAMPLE_AGE = String(INEI.age);

/** Поля те же, что в карточке героя, порядок тот же и в анкете, и в файле. */
export const CHARACTER_QUESTIONS: readonly CharacterQuestion[] = [
  {
    id: 'appearance', short: true, label: 'Внешность', question: 'Что заметят в первую очередь?',
    more: ['Какая деталь выдаёт профессию или прошлое?', 'Как герой двигается и держится?', 'Что в своей внешности он прячет?'],
    example: INEI.appearance,
  },
  {
    id: 'personality', short: true, label: 'Характер', question: 'Как ведёт себя, когда всё идёт не по плану?',
    more: ['Что выводит героя из себя?', 'Ради чего он нарушит собственное правило?', 'Какая привычка мешает ему самому?'],
    example: INEI.personality,
  },
  {
    id: 'interior_life', short: false, label: 'Внутренний мир', question: 'Чего хочет и чего боится?',
    more: ['О чём никому не рассказывает?', 'Что считает своей виной?', 'Чему верит вопреки фактам?'],
    example: 'Боится ошибиться: на её карты полагаются живые люди.',
  },
  {
    id: 'exterior_life', short: false, label: 'Внешнее поведение', question: 'Каким героя видят другие?',
    more: ['Какую роль он играет на людях?', 'Что о нём говорят за спиной?', 'Кому он показывается другим?'],
    example: 'Говорит мало, отвечает точно. Кажется, что сомнений у неё нет.',
  },
  {
    id: 'gap', short: false, label: 'Разрыв', question: 'Где видимое расходится с настоящим?',
    more: ['Кто первым заметит это расхождение?', 'Чего герою будет стоить правда?', 'В какой сцене маска упадёт?'],
    example: 'Все верят её картам, а она нашла приписку, которая им противоречит, и молчит.',
  },
  {
    id: 'backstory', short: false, label: 'Предыстория', question: 'Какое событие сделало героя таким?',
    more: ['Кого он потерял или оставил?', 'Что пообещал и не выполнил?', 'Что из прошлого вернётся в книге?'],
    example: INEI.backstory,
  },
  {
    id: 'quote', short: true, label: 'Реплика', question: 'По какой фразе героя узнают?',
    more: ['Как он говорит: коротко или длинно?', 'Какое слово повторяет?', 'О чём никогда не скажет прямо?'],
    example: 'Город, которого нет, не может быть нанесён дважды.',
  },
];
