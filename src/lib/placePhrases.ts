// Места из двух слов с заглавной: «Лысые Горы», «Малая Нева», «Чёрная Башня» (T-49).
// Порознь их слова похожи на имена: прилагательное и существительное склоняются по-разному, а глагол рядом случайный.
import { normalizeName } from './nameForms';

/** Одно сочетание, как оно написано в тексте: «Лысых Горах». */
export interface Phrase {
  first: string;
  second: string;
  perChapter: number[];
  total: number;
  /** После «в», «из», «под»: места, а не люди. */
  afterPreposition: number;
  afterOn: number;
  /** Рядом глагол и нет предлога: «Чёрный Ворон ответил». «Над Чёрной Башней шёл снег» не считается. */
  acts: number;
  snippet: string;
}

export interface PlacePhrase {
  name: string;
  phrases: Phrase[];
}

const ENDING = /(?:[ыи]й|ой|ая|яя|ое|ее|[ыи]е|[ое]го|[ое]му|[ое]м|[ыи]ми?|ую|юю|ей|[ыи]х)$/;
const PLURAL = /[ыи](?:е|х|ми)$/;
const PLURAL_NOUN = /[ая](?:х|ми?)$/;
const FEMININE = /(?:ая|яя|ую|юю)$/;
const HARD_I = /[гкхжчшщ]$/;
const SOFT = /(?:ий|яя|ее|его|ему|ем|юю|ей|ие|их|ими?)$/;
const PATRONYMIC = /(?:[иы]ч|вн[аыеуо]й?|инична)$/;

/** Похоже на прилагательное, за которым может стоять название. */
export const isEpithet = (word: string) => word.length > 4 && ENDING.test(word) && !PATRONYMIC.test(word);

const isPlural = ({ first, second }: Phrase) => PLURAL.test(first) || (/[ыи]м$/.test(first) && PLURAL_NOUN.test(second));
const isFeminine = ({ first, second }: Phrase) => FEMININE.test(first) || (/(?:ой|ей)$/.test(first) && /[аеиоуыэюяйь]$/.test(second));

function nounStem(phrase: Phrase): string {
  const word = phrase.second;
  const long = isPlural(phrase) ? /(?:[ая]ми|[ая]х|[ая]м|[ое]в|ей)$/ : /(?:[ое]м|[ое]й|ью)$/;
  const stem = word.replace(long, '');
  return stem !== word && stem.length > 2 ? stem : word.length > 3 ? word.replace(/[аяыиуюеоь]$/, '') : word;
}

/** Именительный падеж: из текста, а если там его нет — по остальным формам. */
function nominative(phrases: Phrase[]): string {
  const softEpithet = phrases.some(({ first }) => SOFT.test(first)) && !HARD_I.test(phrases[0].first.replace(ENDING, ''));
  const epithet = (phrases.find((p) => p.first.includes('ё')) ?? phrases[0]).first.replace(ENDING, '');
  const i = softEpithet || HARD_I.test(epithet) ? 'и' : 'ы';
  const stem = nounStem(phrases[0]);
  const seen = (ending: RegExp) => phrases.find((p) => ending.test(p.first))?.second;

  if (phrases.some(isPlural)) {
    const softNoun = phrases.some(({ second }) => /(?:ях|ями?|ей)$/.test(second));
    return `${epithet}${i}е ${seen(/[ыи]е$/) ?? stem + (softNoun || HARD_I.test(stem) ? 'и' : 'ы')}`;
  }
  if (phrases.some(isFeminine)) {
    const soft = phrases.some(({ second }) => /(?:ю|ей|[^гкхжчшщ]и)$/.test(second));
    const noun = seen(/(?:ая|яя)$/) ?? phrases.find((p) => p.second.endsWith('ь'))?.second ?? stem + (soft ? 'я' : 'а');
    return `${epithet}${softEpithet ? 'яя' : 'ая'} ${noun}`;
  }
  const neuter = phrases.find((p) => /[ое]е$/.test(p.first));
  if (neuter) return `${neuter.first} ${neuter.second}`;
  const straight = phrases.find((p) => /(?:[ыи]й|ой)$/.test(p.first));
  return straight ? `${straight.first} ${straight.second}` : `${epithet}${i}й ${stem}`;
}

/**
 * Места среди сочетаний. known — географическое название («Нева»): ему предлог не нужен.
 * Имя с прилагательным («Чёрный Ворон») действует само и без предлога, поэтому сюда не попадает.
 */
export function placePhrases(phrases: Iterable<Phrase>, known: (word: string) => boolean, minCount: number): PlacePhrase[] {
  const groups = new Map<string, Phrase[]>();
  for (const phrase of phrases) {
    const key = normalizeName(`${phrase.first.replace(ENDING, '')} ${nounStem(phrase)}`);
    groups.set(key, [...(groups.get(key) ?? []), phrase]);
  }
  return [...groups.values()].flatMap((group) => {
    const share = (field: 'afterPreposition' | 'afterOn' | 'acts') => group.reduce((n, p) => n + p[field], 0) / total;
    const total = group.reduce((n, p) => n + p.total, 0);
    if (total < minCount || share('acts') >= 0.35) return [];
    const placed = share('afterPreposition') > 0.22 || share('afterPreposition') + share('afterOn') > 0.6;
    return placed || group.some((p) => known(p.second)) ? [{ name: nominative(group), phrases: group }] : [];
  });
}
