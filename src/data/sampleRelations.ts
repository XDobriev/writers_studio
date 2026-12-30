// Отношения героев учебной книги и то, как они меняются по главам. Единственный источник:
// отсюда берут данные демо, учебная книга в аккаунте, лендинг, /svyazi-personazhey и примеры на других страницах.
// Каждая запись опирается на текст своей главы (sampleChapters.ts); будущее ненаписанных глав сюда не попадает.

export interface SampleRelationState {
  /** Кем `to` приходится для `from`. */
  fromSees: string;
  /** Кем `from` приходится для `to`. */
  toSees: string;
  isSecret?: boolean;
}

export interface SampleRelationChange extends SampleRelationState {
  /** Номер главы, к концу которой отношения стали такими. */
  chapter: number;
  /** Что изменилось и почему. */
  note: string;
  /** То же одной строкой для коротких списков. */
  short: string;
}

export interface SampleRelationship extends SampleRelationState {
  from: string;
  to: string;
  history: readonly SampleRelationChange[];
}

/** Иней и Лето: главный пример того, как меняются отношения. */
const INEY_AND_LETO: SampleRelationship = {
  from: 'Иней Ворон',
  to: 'Лето Маркис',
  fromSees: 'Незнакомец',
  toSees: 'Незнакомка',
  history: [
    {
      chapter: 3, fromSees: 'Проводник', toSees: 'Заказчица',
      note: 'Она наняла его в трактире на развилке.',
      short: 'проводник, которого она наняла',
    },
    {
      chapter: 5, fromSees: 'Спутник', toSees: 'Попутчица', isSecret: true,
      note: 'Она скрывает от него приписку на третьей карте.',
      short: 'спутник, от которого скрывает приписку',
    },
    {
      chapter: 6, fromSees: 'Единственный свидетель', toSees: 'Попутчица',
      note: 'Кроме него, ворота Корны не помнит никто.',
      short: 'единственный, кто помнит ворота Корны',
    },
  ],
};

export const SAMPLE_RELATIONSHIPS: readonly SampleRelationship[] = [
  {
    from: 'Иней Ворон',
    to: 'Стен Кальм',
    fromSees: 'Наставник',
    toSees: 'Ученица',
    history: [
      {
        chapter: 5, fromSees: 'Наставник, который недоговаривает', toSees: 'Ученица',
        note: 'В списках из его архива одиннадцать имён, а приписка на карте говорит о двенадцати.',
        short: 'наставник, который недоговаривает',
      },
    ],
  },
  INEY_AND_LETO,
];

export const INEY_LETO_HISTORY = INEY_AND_LETO.history;

/** В базе пара хранится с char_a_id < char_b_id: при перестановке (`swap`) подписи переезжают вместе с id. */
export function relationLabels({ fromSees, toSees, isSecret = false }: SampleRelationState, swap: boolean) {
  return { label_a: swap ? toSees : fromSees, label_b: swap ? fromSees : toSees, is_secret: isSecret };
}
