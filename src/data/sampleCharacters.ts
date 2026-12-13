/** Герои учебной книги: из них создаётся учебная книга, их же показывают демо и лендинг. */
export interface SampleCharacter {
  name: string;
  role: 'protagonist' | 'secondary' | 'minor';
  age: number;
  quote: string;
  backstory: string;
  appearance: string;
  personality: string;
  position: number;
}

export const SAMPLE_CHARACTERS: ReadonlyArray<SampleCharacter> = [
  {
    name: 'Иней Ворон',
    role: 'protagonist',
    age: 31,
    quote: '„Город, которого нет“, — мысленно повторила она, и эти слова легли в её память как мокрое железо в снег.',
    backstory: 'Картограф ордена Тереи. Получила приказ восстановить карту исчезнувшего города Корны.',
    appearance: 'Худая, в тёмном шерстяном плаще картографа с серебряной пряжкой.',
    personality: 'Сдержанная, наблюдательная, склонна к методичной работе с деталями.',
    position: 0,
  },
  {
    name: 'Стен Кальм',
    role: 'secondary',
    age: 64,
    quote: 'Карты лгут чаще, чем люди, потому что людям верят меньше.',
    backstory: 'Хранитель архива Тереи. Знает всё о старых экспедициях.',
    appearance: 'Седой, сухощавый, пальцы испачканы железо-галловыми чернилами.',
    personality: 'Ворчливый, осторожный, преданный архиву.',
    position: 1,
  },
  {
    name: 'Лето Маркис',
    role: 'secondary',
    age: 38,
    quote: 'Тракт не любит тех, кто смотрит назад.',
    backstory: 'Наёмник, встреченный в трактире «Серая Цапля». Бывал в Корне до катастрофы.',
    appearance: 'Шрам через левую бровь, потрёпанная кольчуга, спокойный тяжёлый взгляд.',
    personality: 'Прагматичный, молчаливый, надёжный в бою.',
    position: 2,
  },
];
