import { describe, expect, it } from 'vitest';
import { findHeroes } from './findHeroes';

const find = async (...chapters: string[]) => (await findHeroes(chapters)).map(({ name, count, place }) => `${name} ${count}${place ? ' место' : ''}`).sort();

describe('имена латиницей', () => {
  it('диакритика и притяжательная форма: «Dantès’s» — тот же Dantès', async () => {
    expect(await find('Then Dantès smiled. “No,” said Dantès. The hand of Dantès’s father shook.', 'Here Dantès slept.')).toEqual(['Dantès 4']);
  });

  it('составное имя — одна строка, даже если его слово бывает обычным', async () => {
    expect(await find('Then Ned Land spoke. We saw land, and Ned Land said so. But Ned Land laughed.')).toEqual(['Ned Land 3']);
    expect(await find('Then Monte Cristo smiled. And Monte Cristo said no. So Monte Cristo went out.')).toEqual(['Monte Cristo 3']);
  });

  it('редкое второе слово не меняет привычного имени', async () => {
    const often = 'Then Morrel said no. '.repeat(20);
    expect(await find(`${often}It was Policar Morrel. Yes, Policar Morrel. And Policar said so.`)).toEqual(['Morrel 22', 'Policar 3']);
  });

  it('частица и апостроф внутри имени', async () => {
    expect(await find('Then d’Avrigny said no. And d’Avrigny went out. So d’Avrigny knew. But O’Brien said yes, and O’Brien went, then O’Brien slept.')).toEqual(['O’Brien 3', 'd’Avrigny 3']);
  });

  it('титулы, народы, месяцы, корабли с артиклем и слова с начала предложения — не имена', async () => {
    expect(await find(('The Captain said no. Then the Captain and the Canadian saw the Nautilus. In July they said the French won. Don’t! Perhaps so. '
      + 'On the Abraham Lincoln they slept. ').repeat(4))).toEqual([]);
  });

  it('после «Mr.» и инициала предложение не начинается', async () => {
    expect(await find('It was Mr. Fogg. Then Mr. Fogg and J. Fogg.')).toEqual(['Fogg 3']);
  });

  it('место отличается от героя', async () => {
    expect(await find('He lived in Smyrna. They met in Smyrna and left Smyrna. He was in New York, near New York, from New York.')).toEqual(['New York 3 место', 'Smyrna 3 место']);
  });

  it('русский текст с английскими именами: оба алфавита в одном списке', async () => {
    expect(await find('Тут John вошёл. Олег увидел, как John сел. Потом Олег сказал, что John устал, и Олег ушёл.')).toEqual(['John 3', 'Олег 3']);
  });

  it('французская фраза и названия в русском тексте — не герои', async () => {
    expect(await find('Вечером в доме долго ждали гостей и говорили о погоде. Он сказал: «Eh bien, mon Prince, Dieu merci». И опять: «Mon cher Prince, Dieu merci». Он писал в Word и открывал Excel, а Word и Excel молча ждали. «Ah, Dieu».')).toEqual([]);
  });

  it('немецкий текст, где с заглавной пишут все существительные, героев не выдумывает', async () => {
    expect(await find('Er sah das Haus und den Garten mit dem Baum. Sie nahm das Buch, die Lampe und den Schlüssel. '.repeat(5))).toEqual([]);
  });
});
