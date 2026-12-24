// Анкета в DOCX: заполненная или пустой бланк. Грузится по нажатию вместе с docx.
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { CHARACTER_QUESTIONS } from '../data/characterQuestions';
import { EMPTY_SHEET, isStarted, sheetRows, type HeroSheet } from './characterSheet';

/** Строк под ответ в пустом бланке: хватает, чтобы заполнить от руки. */
const BLANK_LINES = 3;

const line = () => new Paragraph({ children: [new TextRun({ text: '_'.repeat(72), color: 'B0B0B0' })] });
const field = (label: string, value: string) => new Paragraph({
  spacing: { after: 80 },
  children: [new TextRun({ text: `${label}: `, bold: true }), new TextRun(value)],
});
const heading = (text: string) => new Paragraph({ text, heading: HeadingLevel.HEADING_2, spacing: { before: 280, after: 80 } });

function filled(sheet: HeroSheet): Paragraph[] {
  const rows = sheetRows(sheet);
  const labels = new Set(CHARACTER_QUESTIONS.map((q) => q.label));
  return [
    new Paragraph({ text: sheet.name.trim() || 'Без имени', heading: HeadingLevel.HEADING_1 }),
    ...rows.filter((r) => !labels.has(r.label)).map((r) => field(r.label, r.value)),
    ...rows.filter((r) => labels.has(r.label)).flatMap((r) => [
      heading(r.label),
      ...r.value.split(/\n+/).map((text) => new Paragraph({ text, spacing: { after: 80 } })),
    ]),
  ];
}

function blank(): Paragraph[] {
  return [
    new Paragraph({ text: 'Анкета персонажа', heading: HeadingLevel.HEADING_1 }),
    ...['Имя', 'Возраст', 'Роль'].map((label) => field(label, '_'.repeat(40))),
    ...CHARACTER_QUESTIONS.flatMap((q) => [
      heading(q.label),
      new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: q.question, italics: true })] }),
      ...Array.from({ length: BLANK_LINES }, line),
    ]),
  ];
}

export function buildSheetDocx(sheet: HeroSheet = EMPTY_SHEET): Promise<Blob> {
  const started = isStarted(sheet);
  return Packer.toBlob(new Document({
    title: started ? sheet.name.trim() || 'Анкета персонажа' : 'Анкета персонажа',
    creator: ' ',
    styles: { default: { document: { run: { font: 'Times New Roman', size: 24, language: { value: 'ru-RU' } } } } },
    sections: [{ children: started ? filled(sheet) : blank() }],
  }));
}
