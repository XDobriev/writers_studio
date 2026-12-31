// Имена героев латиницей: «Dantès» в английской рукописи и «John» в русской (F-31).
// Отдельный проход: русские имена ищет findHeroes.ts, и правила латиницы на них не влияют.
import { isTitle } from './characterMatching';
import { normalizeName } from './nameForms';
import { snippetAt } from './nameSuggestions';

export interface LatinName {
  name: string;
  perChapter: number[];
  count: number;
  snippet: string;
  place: boolean;
}

const TOKEN = /\p{L}+(?:[-'’]\p{L}+)*|[.!?…]+|\n|[^\s_]/gu;
const LATIN = /^\p{Script=Latin}/u;
const CYRILLIC = /^[А-ЯЁа-яё]/;
/** «Dantès», «d’Avrigny», но не «XIV» и не «I». */
const CAPITALIZED = /^(?:[dl]['’])?\p{Lu}(?:['’]\p{Lu})?\p{Ll}/u;
const SENTENCE_BREAK = /^[.!?…\n«„"“‘(]/;
/** После «Mr.» и «M.» предложение не начинается. */
const ABBREVIATION = /^(?:\p{Lu}|Mr|Mrs|Ms|Mme|Mlle|Messrs|Dr|St|Prof|Capt|Sgt|Lt|Col|Gen|Rev)$/u;
const SUFFIX = /['’](?:s|ll|ve|re|d|m)$/;
const words = (list: string) => new Set(list.split(/\s+/));

const VERB = words(`said says asked replied answered cried exclaimed returned continued added was is had has did does would could
  looked went came took made gave turned felt knew thought saw stood sat ran seemed began smiled laughed nodded shook held heard
  told spoke rose fell kept put let got found wanted whispered murmured shouted muttered`);
const HIS_VERB = /^[а-яё]+(?:[аяеиыоу]л(?:а|и|ся|ась|ись)?|[шс][её]л|шла|ет|ит)$/;
const BEFORE_PLACE = words('in into near through в во из под до через близ около');
const TOWARDS = words('to from at of из на к');
const ARTICLE = words('the a an this that');
const TITLES = words(`comte comtesse vicomte vicomtesse baronne duc duchesse cardinal admiral governor monsieur madame mademoiselle messieurs mesdames signor signora count countess viscount viscountess baron baroness
  duke duchess marquis marquise prince princess king queen emperor empress abbé abbe captain commander colonel general major
  lieutenant sergeant doctor professor father mother uncle aunt brother sister sir madam lady lord master mister mr mrs ms mme mlle
  messrs dr st prof capt sgt lt col gen rev saint excellency majesty highness honor honour`);
const NOT_NAMES = words(`god lord christ jesus heaven providence bible english french german italian spanish russian greek roman latin turkish
  american british european african asian indian chinese japanese arab arabian catholic christian monday tuesday wednesday thursday
  friday saturday sunday january february september october november december chapter part prologue epilogue
  justice government creator nature carnival congress parliament north south east west
  the and but for not you she they his her its our your this that these those what when where which who why how yes`);
/** Бывают и именами: «April said». Месяц ничего не говорит. */
const MONTHS = words('march april may june july august');
/** «Cape Horn», «Château d’If»: слово, которое само по себе ничего не называет, а вместе с другим называет место. */
const PLACE_KIND = words(`cape gulf strait straits bay canal isle isles island islands mount lake river sea ocean street fort bank archipelago
  rue palais palace hotel museum château chateau castle square bridge avenue port porto states city`);
const GEOGRAPHY = words(`europe asia africa america australia france germany england britain scotland ireland austria italy spain portugal
  holland belgium switzerland sweden norway finland poland prussia turkey greece romania hungary russia siberia caucasus china
  japan india egypt canada mexico london paris rome york zealand vienna berlin moscow petersburg marseilles atlantic pacific mediterranean`);

const MIN_COUNT = 3;
const TOKENS_PER_CHECK = 500;
/** В немецком с заглавной пишется каждое существительное: по заглавной букве имён не найти. */
const GERMAN = words('der die das und den dem nicht');
const GERMAN_SHARE = 0.05;

interface Stat {
  shown: string;
  perChapter: number[];
  total: number;
  inside: number;
  nearVerb: number;
  afterPreposition: number;
  /** «Of», «to», «from», «at»: бывает и с людьми, поэтому решает только вместе с отсутствием глаголов. */
  towards: number;
  /** «The Canadian», «the Nautilus»: перед именем человека артикля не бывает. */
  afterArticle: number;
  /** Рядом русское слово: «John вошёл». Во французской фразе внутри русского романа его нет. */
  nearCyrillic: number;
  snippet: string;
}

export async function findLatinNames(chapters: readonly string[], pause: () => Promise<void>): Promise<LatinName[]> {
  if (!chapters.some((text) => /\p{Lu}\p{Script=Latin}/u.test(text) && /[A-Za-z]/.test(text))) return [];
  const stats = new Map<string, Stat>();
  const lowercase = new Map<string, number>();
  const pairs = new Map<string, { first: string; second: string; times: number }>();
  const letters = { latin: 0, cyrillic: 0, german: 0 };
  let read = 0;

  for (const [chapter, text] of chapters.entries()) {
    const tokens = text.matchAll(TOKEN);
    let previous = '\n';
    let sentenceStart = true;
    let previousName = '';
    let current = tokens.next();
    while (!current.done) {
      if (++read % TOKENS_PER_CHECK === 0) await pause();
      const following = tokens.next();
      const { 0: token, index } = current.value;
      const next: string = following.done ? '' : following.value[0];
      let name = '';
      if (LATIN.test(token)) {
        letters.latin++;
        if (GERMAN.has(token)) letters.german++;
        const shown = token.replace(SUFFIX, '');
        const word = normalizeName(shown).replace(/’/g, "'");
        // «Don’t» и «I’m» — не имена.
        if (CAPITALIZED.test(shown) && !/n['’]t$/.test(token)) {
          name = word;
          let stat = stats.get(word);
          if (!stat) stats.set(word, stat = { shown, perChapter: chapters.map(() => 0), total: 0, inside: 0, nearVerb: 0, afterPreposition: 0, towards: 0, afterArticle: 0, nearCyrillic: 0, snippet: '' });
          stat.total++;
          stat.perChapter[chapter]++;
          if (!sentenceStart) {
            stat.inside++;
            stat.snippet ||= snippetAt(text, index, shown.length);
          }
          if ([previous, next].some((w) => VERB.has(w) || HIS_VERB.test(w))) stat.nearVerb++;
          if (BEFORE_PLACE.has(previous.toLowerCase())) stat.afterPreposition++;
          if (TOWARDS.has(previous.toLowerCase())) stat.towards++;
          if (ARTICLE.has(previous.toLowerCase())) stat.afterArticle++;
          if (CYRILLIC.test(previous) || CYRILLIC.test(next)) stat.nearCyrillic++;
          if (previousName) {
            const key = `${previousName} ${word}`;
            const pair = pairs.get(key);
            if (pair) pair.times++;
            else pairs.set(key, { first: previousName, second: word, times: 1 });
          }
        } else lowercase.set(word, (lowercase.get(word) ?? 0) + 1);
        sentenceStart = false;
      } else if (CYRILLIC.test(token)) {
        letters.cyrillic++;
        sentenceStart = false;
      } else if (SENTENCE_BREAK.test(token)) {
        if (token !== '.' || !ABBREVIATION.test(previous)) sentenceStart = true;
      } else if (/^[—–-]$/.test(token) && /[.!?…,:\n]/.test(previous)) sentenceStart = true;
      previousName = name;
      previous = token;
      current = following;
    }
  }

  const foreign = letters.cyrillic > letters.latin;
  if (!foreign && letters.german / letters.latin > GERMAN_SHARE) return [];

  const skipped = (word: string) => TITLES.has(word) || NOT_NAMES.has(word) || isTitle(word);
  const common = (word: string) => (lowercase.get(word) ?? 0) * 3 > stats.get(word)!.total;
  const single = (word: string, { total, nearVerb, afterArticle }: Stat) => !PLACE_KIND.has(word)
    && (GEOGRAPHY.has(word) || afterArticle / total < 0.4) && (!MONTHS.has(word) || nearVerb / total > 0.1);
  const groups = new Map<string, Stat & { parts: number }>();
  for (const [word, stat] of stats) {
    if (skipped(word) || common(word) || stat.inside === 0 || !single(word, stat)) continue;
    if (stat.inside / stat.total < 0.3 && stat.nearVerb === 0) continue;
    if (foreign && (stat.nearCyrillic / stat.total < 0.5 || !(stat.nearVerb + stat.afterPreposition))) continue;
    groups.set(word, { ...stat, parts: 1 });
  }

  // «Monte Cristo», «Ned Land», «New York»: обычное слово входит в имя, только если с заглавной почти всегда стоит в нём.
  const merged = new Set<string>();
  for (const { first, second, times } of [...pairs.values()].sort((a, b) => b.times - a.times)) {
    if (times < 2 || merged.has(first) || merged.has(second) || skipped(first) || skipped(second)) continue;
    const [a, b] = [groups.get(first), groups.get(second)];
    if ((!a && !b) || (a && a.parts > 1) || (b && b.parts > 1)) continue;
    const [one, two] = [stats.get(first)!, stats.get(second)!];
    // «Then Morrel»: слово с заглавной только потому, что открывает предложение.
    if (!one.inside || !two.inside) continue;
    // «Cape Horn»: слово «Cape» стоит и в других названиях, поэтому смотрим на второе.
    const kind = [first, second].findIndex((w) => PLACE_KIND.has(w));
    const share = times / (kind >= 0 ? [two, one][kind].total : a && b ? Math.min(one.total, two.total) : (a ? two : one).total);
    if (share < 0.4) continue;
    // «Старик Dantès», «Policar Morrel»: редкое слово не меняет привычного имени. О паре спросит sameHero.
    if (times / Math.max(a?.total ?? 0, b?.total ?? 0) < 0.2) continue;
    // «The Abraham Lincoln» — корабль, хотя перед «Lincoln» артикля нет.
    if (one.afterArticle / one.total >= 0.4 && ![first, second].some((w) => GEOGRAPHY.has(w) || PLACE_KIND.has(w))) {
      groups.delete(first);
      groups.delete(second);
      merged.add(first).add(second);
      continue;
    }
    const perChapter = a && b ? one.perChapter.map((n, i) => Math.max(n, two.perChapter[i])) : (a ?? b)!.perChapter;
    groups.set(first, {
      ...(a ?? b)!, parts: 2, shown: `${one.shown} ${two.shown}`, perChapter,
      total: a && b ? one.total + two.total - times : (a ?? b)!.total,
      nearVerb: Math.max(one.nearVerb, two.nearVerb), afterPreposition: Math.max(one.afterPreposition, two.afterPreposition), towards: Math.max(one.towards, two.towards),
    });
    groups.delete(second);
    merged.add(first).add(second);
  }

  return [...groups.values()].filter((g) => g.total >= MIN_COUNT).map((g) => {
    const known = g.shown.split(' ').some((w) => GEOGRAPHY.has(normalizeName(w)) || (g.parts > 1 && PLACE_KIND.has(normalizeName(w))));
    const [acts, placed, towards] = [g.nearVerb, g.afterPreposition, g.towards].map((n) => n / g.total);
    return { name: g.shown, perChapter: g.perChapter, count: g.total, snippet: g.snippet, place: known ? acts < 0.5 : acts < 0.1 && (placed > 0.15 || placed + towards > 0.6) };
  });
}
