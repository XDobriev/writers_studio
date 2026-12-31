// Места из двух слов с заглавной: «Лысые Горы», «Малая Нева», «Чёрная Башня» (T-49).
// Порознь их слова похожи на имена: прилагательное и существительное склоняются по-разному, а глагол рядом случайный.
import { normalizeName } from './nameForms';

/** Одно сочетание, как оно написано в тексте: «Лысых Горах». */
export interface Phrase {
  first: string;
  second: string;
  perChapter: number[];
  total: number;
  /** Первое слово не открывает предложение: «Потом Москва уснула» — не место из двух слов. */
  inside: number;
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
const isFeminine = ({ first, second }: Phrase) => FEMININE.test(first) || (/(?:ой|ей)$/.test(first) && /(?:[аеиоуыэюя]|[ое]й)$/.test(second));

function nounStem(phrase: Phrase): string {
  const word = phrase.second;
  const long = isPlural(phrase) ? /(?:[ая]ми|[ая]х|[ая]м|[ое]в|ей)$/ : /(?:[ое]м|[ое]й|ью)$/;
  const stem = word.replace(long, '');
  return stem !== word && stem.length > 2 ? stem : word.length > 2 ? word.replace(/[аяыиуюеоь]$/, '') : word;
}

/** Слова, из которых складывают названия: «в Селе» и «в Замке» сами не говорят, что это «Село» и «Замок». Род, именительный, основа. */
const KIND = new Map(`м двор мост остров лес город бор луг холм дом парк сад посад собор мыс пруд берег хутор перевал тракт порт форт яр лог брод овраг
  замок/замк дворец/дворц рынок/рынк городок/городк переулок/переулк волочек/волочк хребет/хребт кремль монастырь лагерь ручей/ручь
  ж башня гора река улица долина деревня роща бухта станица слобода застава поляна пустыня пещера равнина дорога земля лощина балка
  степь крепость площадь церковь/церкв гавань пристань пустошь топь падь империя
  с село озеро море поле болото место ущелье королевство царство княжество кладбище взморье`
  .split(/\n?\s+(?=[мжс] )|^(?=м )/).filter(Boolean).flatMap((line) => {
    const [gender, ...nouns] = line.split(/\s+/);
    return nouns.map((noun) => {
      const [name, stem = name.replace(/[аяоеь]$/, '')] = noun.split('/');
      return [stem, { gender, name }] as const;
    });
  }));
const PLURALS = new Map(['Острова', 'Леса', 'Города', 'Дома', 'Луга', 'Берега', 'Озёра', 'Сёла', 'Моря', 'Поля', 'Болота', 'Места', 'Ворота']
  .map((name) => [normalizeName(name).slice(0, -1), name]));
/** «Большой», «Лесной»: ударение на окончании. */
const STRESSED = new Set('больш лесн морск городск донск чуж свят золот степн речн ночн родн земн цветн стальн крут кос крив глух сух слеп сед втор шест тверск ямск лугов берегов полев'.split(' '));
/** «Волочк», «Дворц»: в именительном тут появляется гласная, и какая — неизвестно. */
const FLEETING = /[^аеёиоуыэюяс][кцлнрм]$/;

/**
 * Именительный падеж: из текста, а если там его нет — по остальным формам.
 * Когда по ним его не узнать («в Чащобени»), название остаётся как в тексте.
 */
function nominative(phrases: Phrase[], known: (word: string) => string | undefined): string {
  // «Лесной Ручей» — именительный, «Чёрной Башней» — нет.
  const seen = phrases.find((p) => /(?:[ыи]й|ая|яя|[ое]е|[ыи]е)$/.test(p.first)
    || (p.first.endsWith('ой') && (!isFeminine(p) || p.second === 'Ручей')));
  if (seen) return `${seen.first} ${seen.second}`;

  const epithet = (phrases.find((p) => p.first.includes('ё')) ?? phrases[0]).first.replace(ENDING, '');
  const hissing = HARD_I.test(epithet);
  const soft = !hissing && phrases.some(({ first }) => SOFT.test(first));
  const i = soft || hissing ? 'и' : 'ы';
  const stem = nounStem(phrases[0]);
  const seconds = phrases.map((p) => p.second);
  const some = (ending: RegExp) => seconds.some((word) => ending.test(word));

  if (phrases.some(isPlural)) {
    return `${epithet}${i}е ${PLURALS.get(normalizeName(stem)) ?? stem + (some(/(?:ях|ями?|ей)$/) || HARD_I.test(stem) ? 'и' : 'ы')}`;
  }
  const kind = KIND.get(normalizeName(stem));
  const geography = seconds.map(known).find(Boolean);
  const noun = kind?.name ?? geography;
  const shown = noun && noun[0].toUpperCase() + noun.slice(1);
  if (kind?.gender === 'с') return `${epithet}${soft || (/[жчшщ]$/.test(epithet) && !STRESSED.has(normalizeName(epithet))) ? 'ее' : 'ое'} ${shown}`;
  const his = `${epithet}${STRESSED.has(normalizeName(epithet)) ? 'ой' : `${i}й`}`;
  const her = `${epithet}${soft ? 'яя' : 'ая'}`;
  if (shown) return `${(kind ? kind.gender === 'ж' : phrases.some(isFeminine)) ? her : his} ${shown}`;

  if (phrases.some(isFeminine)) {
    const whole = seconds.find((word) => word.endsWith('ь'));
    if (whole) return `${her} ${whole}`;
    if (some(/[ыу]$/) || some(/ой$/) || /[гкх]$/.test(stem) || (/[жчшщц]$/.test(stem) && some(/(?:ей|е)$/))) return `${her} ${stem}а`;
    if (some(/(?:[^ь]ю|ей)$/) || stem.endsWith('и')) return `${her} ${stem}я`;
    if (some(/е$/) && !/[нл]$/.test(stem)) return `${her} ${stem}а`;
  } else if (!FLEETING.test(stem) && !some(/[юяи]$/)) return `${his} ${stem}`;
  const { first, second } = phrases.reduce((a, b) => (b.total > a.total ? b : a));
  return `${first} ${second}`;
}

/**
 * Места среди сочетаний. known — географическое название («Нева»): ему предлог не нужен.
 * Имя с прилагательным («Чёрный Ворон») действует само и без предлога, поэтому сюда не попадает.
 */
export function placePhrases(phrases: Iterable<Phrase>, known: (word: string) => string | undefined, minCount: number): PlacePhrase[] {
  const groups = new Map<string, Phrase[]>();
  for (const phrase of phrases) {
    const key = normalizeName(`${phrase.first.replace(ENDING, '')} ${nounStem(phrase)}`);
    groups.set(key, [...(groups.get(key) ?? []), phrase]);
  }
  return [...groups.values()].flatMap((group) => {
    const share = (field: 'afterPreposition' | 'afterOn' | 'acts') => group.reduce((n, p) => n + p[field], 0) / total;
    const total = group.reduce((n, p) => n + p.total, 0);
    if (total < minCount || share('acts') >= 0.35 || !group.some((p) => p.inside)) return [];
    const placed = share('afterPreposition') > 0.22 || share('afterPreposition') + share('afterOn') > 0.6;
    return placed || group.some((p) => known(p.second)) ? [{ name: nominative(group, known), phrases: group }] : [];
  });
}
