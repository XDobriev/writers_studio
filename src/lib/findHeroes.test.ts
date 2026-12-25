import { describe, expect, it } from 'vitest';
import { findHeroes } from './findHeroes';

const names = async (...chapters: string[]) => (await findHeroes(chapters)).filter((h) => !h.place).map((h) => h.name);
const find = async (name: string, ...chapters: string[]) => (await findHeroes(chapters)).find((h) => h.name === name);

describe('findHeroes', () => {
  it('падежи одного имени — один герой со счётом по главам', async () => {
    const hero = await find('Олег', 'Утром пришёл Олег. Марта дала Олегу письмо.', 'Здесь его нет.', 'Она не узнала Олега. Рядом с Олегом стояла тень.');
    expect(hero).toMatchObject({ count: 4, perChapter: [2, 0, 2], place: false });
    expect(hero?.snippet).toContain('пришёл Олег');
  });

  it('слово только в начале предложений и обычное слово с заглавной — не имена', async () => {
    expect(await names('Вечер настал. Вечер длился. Вечер кончился. Потом Дом стоял, дом молчал, дом ждал, а Дом и Дом.')).toEqual([]);
  });

  it('имя без падежей, которое чаще открывает предложение, находится, потому что герой действует', async () => {
    expect(await names('Иней замолчала. Иней вернулась. Иней поняла всё. «Да», — сказала Иней.')).toEqual(['Иней']);
  });

  it('обращение и призыв в репликах — не имя', async () => {
    expect(await names('Он сказал:— Слушай, друг.\n— Слушай, — ответил тот.\n«Слушай!» — Слушай же.')).toEqual([]);
  });

  it('имя с отчеством — одна строка, тёзки с разным отчеством — разные', async () => {
    const text = 'Вошла Марья Ивановна. За Марьей Ивановной шёл Иван Кузмич. Там был Иван Кузмич и ещё Иван Кузмич. ' +
      'Тут Иван Игнатьич вздохнул, а Иван Игнатьич умел. Потом Марья Ивановна ушла, и Иван Игнатьич тоже.';
    expect((await names(text)).sort()).toEqual(['Иван Игнатьич', 'Иван Кузмич', 'Марья Ивановна']);
  });

  it('два написания отчества — одно имя, второе уходит в другие имена', async () => {
    const hero = await find('Петр Андреич', 'Тут Петр Андреич встал. Вот Петр Андреич сел. Был Петр Андреич прав. А Петр Андреевич спал, и Петр Андреевич видел сон. Ах, Петр Андреевич!');
    expect(hero?.also).toEqual(['Петр Андреевич']);
  });

  it('фамилия героини, которую в тексте всегда склоняли, приводится к именительному', async () => {
    expect(await names('Он видел Соню Мармеладову. Потом Соня ушла, она звала Соню. Он пришёл к Соне Мармеладовой, а у Сони Мармеладовой было тихо. О Соне Мармеладовой молчали.'))
      .toEqual(['Соня Мармеладова']);
  });

  it('места отделены от героев, «в Москву» становится Москвой', async () => {
    const found = await findHeroes(['Он жил в Оренбурге. Зимой Оренбург спит. Письмо из Оренбурга пришло поздно. Под Оренбургом снег. Он ехал в Москву, думал идти на Москву и снова в Москву.']);
    expect(found.map((h) => [h.name, h.place])).toEqual(expect.arrayContaining([['Оренбург', true], ['Москва', true]]));
    expect(found.every((h) => h.place)).toBe(true);
  });

  it('ё и е — одно имя', async () => {
    const hero = await find('Пётр', 'Там Пётр сел, здесь Петр встал, и снова Пётр молчал. А Пётр всё видел.');
    expect(hero?.count).toBe(4);
  });

  it('без кириллицы и без текста искать нечего', async () => {
    expect(await findHeroes([])).toEqual([]);
    expect(await findHeroes(['', ''])).toEqual([]);
    expect(await findHeroes(['Then John said to John that John was late.'])).toEqual([]);
  });

  it('отменённый поиск бросает AbortError', async () => {
    const abort = new AbortController();
    const search = findHeroes(['И Олег шёл. '.repeat(20_000)], { signal: abort.signal, sliceMs: 0 });
    abort.abort();
    await expect(search).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('уступает страницу и внутри одной огромной главы', async () => {
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 0);
    await findHeroes(['И тогда Олег шёл домой. '.repeat(40_000)], { sliceMs: 5 });
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(3);
  });
});
