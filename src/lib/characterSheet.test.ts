import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { buildSheetDocx } from './characterSheetDocx';
import { cleanAge, cleanAnswer, EMPTY_SHEET, heroInitials, isStarted, replyLine, sheetFileName, sheetText } from './characterSheet';

const MARTA = { ...EMPTY_SHEET, name: 'Марта Вересова', age: '25', personality: 'Весёлая.', gap: 'Шутит о побеге.\nСобрала чемодан.' };
async function docxText(sheet?: typeof MARTA) {
  const zip = await JSZip.loadAsync(await (await buildSheetDocx(sheet)).arrayBuffer());
  return (await zip.file('word/document.xml')!.async('string')).replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
}

describe('анкета персонажа', () => {
  it('начата, как только изменено любое поле, даже роль', () => {
    expect(isStarted(EMPTY_SHEET)).toBe(false);
    expect(isStarted({ ...EMPTY_SHEET, name: '  ' })).toBe(false);
    expect(isStarted({ ...EMPTY_SHEET, role: 'minor' })).toBe(true);
    expect(isStarted(MARTA)).toBe(true);
  });

  it('реплика встаёт в диалог при любом конце и без лишних кавычек', () => {
    expect(replyLine('Я открою.')).toBe('Я открою,');
    expect(replyLine('«Кто там?»')).toBe('Кто там?');
    expect(replyLine('— Уходите!')).toBe('Уходите!');
    expect(replyLine('Не знаю…')).toBe('Не знаю…');
    expect(replyLine('Не знаю...')).toBe('Не знаю...');
    expect(replyLine('Иду,')).toBe('Иду,');
    expect(replyLine(' «» ')).toBe('');
  });

  it('текст содержит все ответы, а пустая анкета копируется бланком', () => {
    expect(sheetText(MARTA)).toBe(
      'Имя: Марта Вересова\nВозраст: 25\nРоль: Главный герой\nХарактер: Весёлая.\nРазрыв: Шутит о побеге.\nСобрала чемодан.');
    expect(sheetText(EMPTY_SHEET).split('\n')).toHaveLength(10);
    expect(sheetText(EMPTY_SHEET)).toContain('Реплика:');
  });

  it('чистит вставленное из Word и возраст', () => {
    expect(cleanAnswer('а\u000Bб\r\nв\u0000\u001F')).toBe('а\nб\nв');
    expect(cleanAge('около 25 лет')).toBe('25');
    expect(cleanAge('25–30 лет')).toBe('25');
    expect(cleanAge('1 200 лет')).toBe('1200');
    expect(cleanAge('много')).toBe('');
  });

  it('инициалы и имя файла', () => {
    expect(heroInitials('Марта Вересова')).toBe('МВ');
    expect(heroInitials(' ')).toBe('?');
    expect(sheetFileName({ ...EMPTY_SHEET, name: 'Марта / «Лиса»?' })).toBe('Анкета персонажа. Марта «Лиса».docx');
    expect(sheetFileName(EMPTY_SHEET)).toBe('Анкета персонажа.docx');
  });

  it('DOCX: имя, возраст, роль и заполненные ответы абзацами; пустых полей нет', async () => {
    const text = await docxText(MARTA);
    for (const part of ['Марта Вересова', 'Возраст: 25', 'Роль: Главный герой', 'Разрыв\nШутит о побеге.\nСобрала чемодан.']) expect(text).toContain(part);
    expect(text).not.toContain('Предыстория');
  });

  it('пустой бланк: все поля с вопросами и без ответов примера', async () => {
    const text = await docxText();
    for (const part of ['Имя: ____', 'Внешность', 'Чего хочет и чего боится?', 'Реплика']) expect(text).toContain(part);
    expect(text).not.toContain('картографа');
  });
});
