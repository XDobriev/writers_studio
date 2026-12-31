/**
 * Единственные правила поиска персонажей в тексте: подсветка и карточка при наведении, связи глав
 * при сохранении и поиск по всей книге в БД (RPC получает готовое тело шаблона).
 *
 * - Слово, записанное в карточке с заглавной, ищется только с заглавной («Лев» ≠ «лев»).
 *   Строчные прозвища и слова из TITLE_WORDS — в любом регистре; звание от 5 букв — по своим падежам.
 *   Прямой, типографский и модифицирующий апострофы («Д'Артаньян») — один знак.
 * - Имя из одного слова и «другие имена»: до 4 букв — точно; от 5 — по основе (len-2, но не короче 4)
 *   плюс до 4 букв; латиница — целиком, допускается «s» и русское окончание. Короткая основа цепляла бы посторонние слова («Мария» ≠ «март»).
 * - Добавленная падежная форма («Мирой» при имени «Мира») — только точно, иначе цепляет «Мирона».
 *   То же для «другого имени», повторяющего слово из имени («Петрова» у Анны Петровой).
 * - Имя из нескольких слов находится целиком в любых падежах и по частям. Часть до 4 букв — только
 *   как написана, от 5 — по списку падежных форм, не по основе («Ветрова» ≠ «ветром»).
 * - Часть, общая для двух персонажей, не засчитывается никому; имя, записанное отдельно
 *   (всё имя из одного слова или «другое имя»), побеждает часть чужого имени.
 */
import { nameWordForms, normalizeName, vocativeForm } from './nameForms';

export interface MatchSource {
  id: string;
  name: string;
  aliases?: string[] | null;
  /** Свои формы слова вместо правил для имён героя (названия мест): ищутся только целые формы. */
  wordForms?: (word: string) => string[];
  /**
   * Нарицательное название (статья энциклопедии): склоняются и короткие слова, заглавная буква решает
   * всегда (звания и порядковые слова — не исключение), знаки между словами — как в названии («Дело №5»).
   */
  common?: boolean;
}

export interface CharacterMatcher {
  /** Тело регулярного выражения без границ слова, общее для JS и Postgres; null — искать нечего. */
  body: string | null;
  /** Части имени, которые есть и у другого персонажа и поэтому никому не засчитываются. */
  sharedWords: string[];
}

const MIN_STEM = 4;
export const LONG_WORD = 5;
const LETTERS = 'а-яА-ЯёЁa-zA-Z';

// Звания, родство и обозначения: отдельно частью имени не считаются и пишутся в тексте со строчной.
const TITLE_WORDS = new Set(
  ('дядя дядюшка тетя тетушка дед дедушка баба бабушка бабка мама мать матушка папа отец батюшка брат сестра ' +
    'сын дочь доктор профессор учитель капитан майор полковник генерал лейтенант сержант рядовой адмирал ' +
    'инспектор комиссар следователь господин госпожа мистер миссис мисс сэр леди лорд мадам мсье месье ' +
    'синьор фрау герр пан пани барон баронесса граф графиня князь княгиня княжна царь царица царевич царевна ' +
    'король королева принц принцесса герцог герцогиня император императрица рыцарь монах монахиня священник ' +
    'старец старик старуха святой святая старый старая молодой молодая маленький маленькая младший старший ' +
    'великий девочка мальчик девушка парень женщина мужчина человек незнакомец незнакомка хозяин хозяйка ' +
    'фон ван дер ибн бен оглы кызы mr mrs miss dr sir lady lord von van').split(' '),
);

interface Alternative {
  pattern: string;
  weight: number;
}

// «Пётр III», «Пётр Первый»: номер отдельно никого не называет и пишется в тексте по-разному.
const NUMBER_WORD = /^([ivxlc]+|перв(ый|ая)|втор(ой|ая)|трет(ий|ья)|четверт(ый|ая)|пят(ый|ая)|шест(ой|ая)|седьм(ой|ая)|восьм(ой|ая))$/;

const isNumber = (word: string) => NUMBER_WORD.test(normalizeName(word));
const tokenize = (s: string): string[] => Array.from(s.matchAll(/[\p{L}\p{N}]+(?:[-'’ʼ][\p{L}\p{N}]+)*/gu), (m) => m[0]);
export const isTitle = (word: string) => TITLE_WORDS.has(normalizeName(word));
const needsCapital = (word: string) => word[0] !== word[0].toLowerCase() && !isTitle(word);
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Прямой, типографский («Д’Артаньян» из Word) и модифицирующий апострофы — один знак.
const APOSTROPHES = "'’ʼ";

// Регистр и «ё» задаются классами букв, а не флагами: так шаблон одинаково работает в JS и Postgres.
function textPattern(text: string, capital: boolean): string {
  return [...text]
    .map((char, i) => {
      if (APOSTROPHES.includes(char)) return `[${APOSTROPHES}]`;
      const lower = char.toLowerCase();
      const upper = char.toUpperCase();
      if (lower === upper || upper.length !== 1) return escapeRegExp(char);
      const yo = lower === 'е' || lower === 'ё';
      const caps = yo ? 'ЕЁ' : upper;
      if (capital && i === 0) return yo ? `[${caps}]` : caps;
      return `[${yo ? 'её' : lower}${caps}]`;
    })
    .join('');
}

/**
 * Буквы и цифры, рядом с которыми имя — часть другого слова: латиница, греческий, кириллица, армянский,
 * иврит, арабский, грузинский. Перечнем, а не `\p{L}\p{N}`: тот браузер собирает из 418 диапазонов заново для
 * каждого выражения, и со 150 героями телефон замирал на полторы секунды после каждой паузы в наборе (T-50).
 */
const WORD_CHAR = '0-9A-Za-z_\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02AF\\u0370-\\u0373\\u0376-\\u037D\\u037F\\u0386\\u0388-\\u0481' +
  '\\u048A-\\u0556\\u0561-\\u0587\\u05D0-\\u05EA\\u0620-\\u064A\\u10A0-\\u10FF\\u1E00-\\u1FBC';

export function characterRegExp(body: string, flags = 'u'): RegExp {
  return new RegExp(`(?<![${WORD_CHAR}])${body}(?![${WORD_CHAR}])`, flags);
}

// Буквы имени вне русского и латинского алфавита («Андрій», «Гүлнәр») тоже могут быть в окончании.
function tailClass(word: string): string {
  const extra = [...word].filter((c) => /\p{L}/u.test(c) && !/[а-яёa-z]/i.test(c));
  return `[${LETTERS}${[...new Set(extra.flatMap((c) => [c.toLowerCase(), c.toUpperCase()]))].join('')}]`;
}

function exact(word: string, capital = needsCapital(word)): Alternative {
  const text = normalizeName(word);
  return { pattern: textPattern(text, capital), weight: text.length };
}

/**
 * Падежи слова-звания. Для обычного существительного на «-ева/-ова» («королева») список фамильных
 * форм неполон, поэтому добавлены «-ы» и «-е».
 */
function titleForms(word: string): string[] {
  const forms = nameWordForms(word);
  const normalized = normalizeName(word);
  return /(ова|ева)$/.test(normalized)
    ? [...new Set([...forms, `${normalized.slice(0, -1)}ы`, `${normalized.slice(0, -1)}е`])]
    : forms;
}

function anyForm(forms: string[], capital: boolean): string {
  return `(?:${[...forms].sort((a, b) => b.length - a.length).map((f) => textPattern(f, capital)).join('|')})`;
}

type WordRules = Pick<MatchSource, 'wordForms' | 'common'>;

/** Латинское имя не склоняется: по основе «Marie» находила бы «Marius», а «Carol» — «Caroline». */
const LATIN_WORD = /^[\p{Script=Latin}'’ʼ-]+$/u;

const startsWithCapital = (word: string) => word[0] !== word[0].toLowerCase();

function singleWord(word: string, onlyExact: boolean, { wordForms, common }: WordRules): Alternative | null {
  if (word.length < 2) return null;
  if (common && wordForms) {
    return { pattern: anyForm(onlyExact ? [normalizeName(word)] : wordForms(word), startsWithCapital(word)), weight: word.length };
  }
  if (onlyExact || word.length < LONG_WORD) return exact(word);
  if (wordForms) return { pattern: anyForm(wordForms(word), needsCapital(word)), weight: word.length };
  // Звание ищется по своим падежам: основа «стар…» цепляла бы «старый», «стараясь», «старт» (B-41).
  if (isTitle(word)) {
    return { pattern: anyForm(titleForms(word), false), weight: word.length };
  }
  if (LATIN_WORD.test(word)) {
    // «The Morrels»; русское окончание пишут и слитно: «Jacksonу». Другой повтор вместо {0,4} база отклонит.
    const { pattern, weight } = exact(word);
    return { pattern: `${pattern}[а-яёs]{0,4}`, weight };
  }
  const stem = normalizeName(word).slice(0, Math.max(word.length - 2, MIN_STEM));
  return { pattern: `${textPattern(stem, needsCapital(word))}${tailClass(word)}{0,4}`, weight: word.length };
}

/** Знаки между словами названия («№», «+», тире) для класса символов. */
const gapSigns = (gap: string) => [...new Set(gap.replace(/[\s«»"()]/g, ''))].map((c) => `\\u{${c.codePointAt(0)!.toString(16)}}`).join('');

/** Имя из нескольких слов целиком, каждое слово в любом падеже. */
function phrase(term: string, words: string[], { wordForms, common }: WordRules): Alternative {
  let pattern = '';
  let rest = term;
  words.forEach((word, i) => {
    const at = rest.indexOf(word);
    if (i > 0) pattern += rest.slice(0, at).includes('.') ? '\\.?\\s*' : `[\\s«»"()${common ? gapSigns(rest.slice(0, at)) : ''}]+`;
    rest = rest.slice(at + word.length);
    const forms = wordForms ? wordForms(word) : nameWordForms(word, { surname: i > 0 });
    pattern += anyForm(forms, common ? startsWithCapital(word) : needsCapital(word) && !isNumber(word));
  });
  return { pattern, weight: words.join(' ').length };
}

interface Terms {
  id: string;
  /** Записанное в карточке: ищется всегда. */
  explicit: Alternative[];
  /** Записанное отдельным словом — имеет преимущество перед частью чужого имени. */
  singles: RegExp[];
  /** Формы частей имени из нескольких слов (нормализованные) с самими частями. */
  parts: { word: string; forms: string[] }[];
}

/** «Другое имя», совпадающее с формой имени или другого прозвища, — это добавленный падеж. */
function isAddedForm(word: string, bases: string[]): boolean {
  const normalized = normalizeName(word);
  return bases.some(
    (base) =>
      normalizeName(base) !== normalized &&
      (nameWordForms(base).includes(normalized) || vocativeForm(base) === normalized),
  );
}

function cardWords({ name, aliases }: Pick<MatchSource, 'name' | 'aliases'>) {
  const nameWords = tokenize(name);
  const others = (aliases ?? []).map((a) => ({ term: a, words: tokenize(a) }));
  const singleAliases = others.filter((o) => o.words.length === 1).map((o) => o.words[0]);
  return { nameWords, others, singleAliases, bases: [...nameWords, ...singleAliases] };
}

/** Слова карточки, у которых бывают свои падежи: из имени и однословные прозвища, кроме уже добавленных форм. */
export function baseWords(character: Pick<MatchSource, 'name' | 'aliases'>): string[] {
  const { nameWords, singleAliases, bases } = cardWords(character);
  return [
    ...nameWords.filter((w) => (nameWords.length > 1 ? w.length >= 3 && !isNumber(w) : w.length >= 2)),
    ...singleAliases.filter((w) => w.length >= 2 && !isAddedForm(w, bases)),
  ].filter(needsCapital);
}

function termsOf({ id, name, aliases, wordForms, common }: MatchSource): Terms {
  const rules = { wordForms, common };
  const { nameWords, others, bases } = cardWords({ name, aliases });
  const explicit: Alternative[] = [];
  const singles: RegExp[] = [];
  const add = (term: string, words: string[], onlyExact: boolean) => {
    if (words.length > 1) {
      explicit.push(phrase(term, words, rules));
      return;
    }
    const alternative = words.length === 1 ? singleWord(words[0], onlyExact, rules) : null;
    if (!alternative) return;
    explicit.push(alternative);
    singles.push(characterRegExp(alternative.pattern));
  };
  add(name, nameWords, false);
  // Прозвище, повторяющее слово из имени из нескольких слов («Петрова» у Анны Петровой), — то же
  // слово, а не новое имя: ищется точно, иначе его основа накроет формы чужой фамилии (B-36).
  const repeatsNameWord = (word: string) =>
    nameWords.length > 1 && nameWords.some((w) => normalizeName(w) === normalizeName(word));
  for (const { term, words } of others) {
    add(term, words, words.length === 1 && (isAddedForm(words[0], bases) || repeatsNameWord(words[0])));
  }

  const parts = nameWords.length < 2 ? [] : nameWords.flatMap((word, i) => {
    if (word.length < 3 || !needsCapital(word) || isNumber(word)) return [];
    const forms = word.length < LONG_WORD ? [normalizeName(word)] : nameWordForms(word, { surname: i > 0 });
    return [{ word, forms }];
  });

  return { id, explicit, singles, parts };
}

const cache = new WeakMap<MatchSource[], Map<string, CharacterMatcher>>();

export function buildCharacterMatchers(characters: MatchSource[]): Map<string, CharacterMatcher> {
  const cached = cache.get(characters);
  if (cached) return cached;

  const all = characters.map(termsOf);
  const partOwners = new Map<string, Set<string>>();
  for (const terms of all) {
    for (const form of terms.parts.flatMap((p) => p.forms)) {
      partOwners.set(form, (partOwners.get(form) ?? new Set()).add(terms.id));
    }
  }
  const sharedPart = (form: string, id: string) => [...(partOwners.get(form) ?? [])].some((owner) => owner !== id);
  const writtenBy = (terms: Terms, form: string) => terms.singles.some((r) => r.test(capitalize(form)));

  const result = new Map<string, CharacterMatcher>();
  for (const terms of all) {
    const takenByOther = (form: string) =>
      sharedPart(form, terms.id) || all.some((other) => other.id !== terms.id && writtenBy(other, form));
    const alternatives = [...terms.explicit];
    const sharedWords: string[] = [];
    for (const { word, forms } of terms.parts) {
      alternatives.push(...forms.filter((f) => !takenByOther(f)).map((f) => exact(f, true)));
      const nominative = normalizeName(word);
      if (sharedPart(nominative, terms.id) && !all.some((t) => writtenBy(t, nominative))) sharedWords.push(word);
    }
    const unique = [...new Map(alternatives.map((a) => [a.pattern, a])).values()];
    unique.sort((a, b) => b.weight - a.weight);
    result.set(terms.id, {
      body: unique.length ? `(?:${unique.map((a) => a.pattern).join('|')})` : null,
      sharedWords,
    });
  }
  cache.set(characters, result);
  return result;
}

/** Персонаж, чьё упоминание накрывает позицию в тексте; при наложении — самое длинное. */
export function findCharacterAt(text: string, offset: number, characters: MatchSource[]): string | null {
  const matchers = buildCharacterMatchers(characters);
  let best: { id: string; length: number } | null = null;
  for (const { id } of characters) {
    const body = matchers.get(id)?.body;
    if (!body) continue;
    for (const match of text.matchAll(characterRegExp(body, 'gu'))) {
      const length = match[0].length;
      if (match.index <= offset && offset < match.index + length && length > (best?.length ?? 0)) {
        best = { id, length };
      }
    }
  }
  return best?.id ?? null;
}

/** id персонажей, упомянутых в plain-тексте. */
export function findMentionedCharacters(text: string, characters: MatchSource[]): string[] {
  const matchers = buildCharacterMatchers(characters);
  return characters
    .filter((c) => {
      const body = matchers.get(c.id)?.body;
      return !!body && characterRegExp(body).test(text);
    })
    .map((c) => c.id);
}
