// Издания для прогона на полных романах (T-49). Тексты общедоступные, в репозиторий не кладутся:
// скачиваются во временную папку и сверяются с контрольной суммой.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CORPUS = 'https://raw.githubusercontent.com/nevmenandr/word2vec-russian-novels/718f41fd964c7445bbd2855af3c4398112a1f1d3/books_before/';
const WIKISOURCE = 'https://ru.wikisource.org/w/api.php?action=parse&prop=text&format=json&formatversion=2&oldid=';
const UA = { 'User-Agent': 'novels-check/1.0' };

export const EDITIONS = {
  kapdochka: {
    title: 'Капитанская дочка', language: 'ru', source: 'Викитека, собрание сочинений 1960, главы I–XIV (закреплённые версии страниц)',
    revisions: [5755302, 5755303, 5753695, 5112022, 5633545, 5634858, 5633543, 5112026, 5634918, 5633532, 5633518, 5633544, 5634866, 5617230],
    chapters: 14, sha256: '971e909dadf66584f6af21f8cff3d8d900109244413fef07c05c3b0d9cbf198a',
  },
  prestuplenie: { title: 'Преступление и наказание', language: 'ru', source: 'корпус word2vec-russian-novels', url: `${CORPUS}CrimeAndPunishment.txt`, chapters: 41, sha256: '4e9f09e0f8f21037318c588f5e8860907041eb19743c31ce8ef8d023bf4063e9' },
  voina: { title: 'Война и мир', language: 'ru', source: 'корпус word2vec-russian-novels', url: `${CORPUS}WarAndPeace.txt`, blankBreaks: true, chapters: 360, sha256: '926ddb1a271b6351ab4089c0885d83a12271f9b64fffd13b8ba2825f15f8749e' },
  montekristo: { title: 'Граф Монте-Кристо', language: 'en', source: 'Project Gutenberg, № 1184', url: 'https://www.gutenberg.org/cache/epub/1184/pg1184.txt', chapters: 117, sha256: 'dc787e40f58c1b63ff52cb13fe5042e2f7f51c8636fc952f432db417bc0b079a' },
  lie: { title: 'Двадцать тысяч лье под водой', language: 'en', source: 'Project Gutenberg, № 164', url: 'https://www.gutenberg.org/cache/epub/164/pg164.txt', chapters: 46, sha256: '8fd2f69d186223690b3f008ff5ac24594345f6e2cc750a5c2f773820a84b989d' },
};

const HEADING = {
  // «Х» в номерах бывает кириллической.
  ru: /^\s*(?:[IVXLCХ]+\.?|ЭПИЛОГ)\s*$/,
  en: /^\s*(?:Chapter \d+\.|CHAPTER [IVXLC]+\b).*$/,
};

/** Подписи томов и частей между главами — не текст главы. */
const PART = /^(?:ЧАСТЬ [А-Я]+|ЭПИЛОГ|Л\. ?Н\. Толстой «.*|(?:VOLUME|BOOK|PART) [A-Z]+)$/;

/**
 * Абзацы главы. У Gutenberg строки перенесены по ширине: абзац кончается пустой строкой.
 * blankBreaks: во 2–4 томах «Войны и мира» номера глав потеряны, граница — две пустые строки подряд.
 */
function split(text, { language, blankBreaks }) {
  const body = language === 'en'
    ? text.slice(text.indexOf('*** START OF'), text.indexOf('*** END OF')).replace(/^.*\n/, '')
    : text;
  const chapters = [];
  let paras = null;
  let blanks = 0;
  for (const block of body.replace(/\r/g, '').split(language === 'en' ? /\n\s*\n/ : /\n/)) {
    const line = block.replace(/[ \t]*\n[ \t]*/g, ' ').trim();
    if (!line) {
      if (blankBreaks && ++blanks === 2) chapters.push(paras = []);
      continue;
    }
    blanks = 0;
    if (PART.test(line)) continue;
    if (HEADING[language].test(block.trim().split('\n')[0])) chapters.push(paras = []);
    else paras?.push(line);
  }
  // Оглавление и пустые части — не главы.
  return chapters.filter((c) => c.join(' ').length > 400);
}

async function wikisource(revisions) {
  const chapters = [];
  for (const id of revisions) {
    let answer;
    for (let tries = 0; ; tries++) {
      answer = await fetch(WIKISOURCE + id, { headers: UA });
      if (answer.ok || tries === 4) break;
      await new Promise((r) => setTimeout(r, 6000));
    }
    if (!answer.ok) throw new Error(`Викитека: ${answer.status}`);
    const { parse } = await answer.json();
    chapters.push([...parse.text.replace(/<(style|script|table|sup)[\s\S]*?<\/\1>/g, '').matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
      .map((m) => m[1].replace(/<br[^>]*>/g, ' ').replace(/<[^>]+>/g, '').replace(/&#160;|&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim())
      .filter(Boolean));
    await new Promise((r) => setTimeout(r, 1200));
  }
  return chapters;
}

/** Файл `<ключ>.json` — главы, глава — список абзацев. */
export async function fetchEdition(key, dir = join(tmpdir(), 'avtorstudio-novels')) {
  const edition = EDITIONS[key];
  const file = join(dir, `${key}.json`);
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    const answer = edition.url && await fetch(edition.url, { headers: UA });
    if (answer && !answer.ok) throw new Error(`${edition.title}: ${answer.status}`);
    writeFileSync(file, JSON.stringify(edition.url ? split(await answer.text(), edition) : await wikisource(edition.revisions)));
  }
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
  return { file, sha256, changed: sha256 !== edition.sha256 };
}
