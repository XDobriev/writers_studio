// @vitest-environment jsdom
import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('./supabase', () => ({
  ensureAuthReady: vi.fn(),
  supabase: {
    storage: {
      from: () => ({
        upload: () => Promise.resolve({ error: null }),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://x/${path}` } }),
      }),
    },
  },
}));
// В jsdom нет createImageBitmap: как и браузер, «открываем» только PNG.
vi.mock('./imageOptimize', () => ({
  optimizeImage: (file: File) =>
    file.type === 'image/png' ? Promise.resolve(file) : Promise.reject(new Error('decode')),
}));

import JSZip from 'jszip';
import { Document, Packer, Paragraph, ImageRun } from 'docx';
import { uploadImportedImages } from './chapterImages';
import { parseManuscript } from './importManuscript';
import { splitManuscript } from './importSplit';
import { clearImportNotice, readImportNotice, saveImportNotice } from './importNotice';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

/** DOCX с тремя картинками; вторая переделана во внешнюю ссылку (r:link), как в файлах Word. */
async function docxWithExternalImage(): Promise<ArrayBuffer> {
  const picture = () => new Paragraph({ children: [new ImageRun({ data: PNG, transformation: { width: 10, height: 10 }, type: 'png' })] });
  const doc = new Document({ sections: [{ children: [new Paragraph('Текст'), picture(), picture(), picture()] }] });
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc));
  let xml = await zip.file('word/document.xml')!.async('string');
  let seen = 0;
  xml = xml.replace(/<a:blip r:embed="[^"]*"/g, (m) => (++seen === 2 ? '<a:blip r:link="rIdExternal"' : m));
  zip.file('word/document.xml', xml);
  const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
  zip.file('word/_rels/document.xml.rels', rels.replace(
    '</Relationships>',
    '<Relationship Id="rIdExternal" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="http://example.invalid/a.png" TargetMode="External"/></Relationships>',
  ));
  return zip.generateAsync({ type: 'arraybuffer' });
}

describe('подсчёт неперенесённых картинок', () => {
  it('DOCX: внешняя картинка по ссылке входит в счётчик, остальные переносятся', async () => {
    const parsed = await parseManuscript(await docxWithExternalImage(), 'a.docx');
    const { htmls, skipped } = await uploadImportedImages('u', 'b', parsed.units.map((u) => u.html), parsed.images);
    expect(skipped).toBe(1);
    expect(htmls.join('').match(/<img src="https:/g)).toHaveLength(2);
    expect(htmls.join('')).not.toContain('data-import-id');
  });

  it('неподдерживаемый формат и картинки сверх лимита 150 входят в счётчик', async () => {
    const images = new Map(Array.from({ length: 152 }, (_, i) =>
      [`img${i}`, { bytes: PNG, mime: i === 0 ? 'image/x-wmf' : 'image/png' }] as const));
    const html = [...images.keys()].map((id) => `<img data-import-id="${id}">`).join('');
    const { skipped } = await uploadImportedImages('u', 'b', [html], images);
    expect(skipped).toBe(3); // WMF и две за лимитом
  });
});

// B-57: весь путь файла до главы: разбор → деление на главы → загрузка картинок.
describe('описание картинки при создании книги', () => {
  it('DOCX: «Альтернативный текст» доходит до <img alt> в тексте главы', async () => {
    const doc = new Document({ sections: [{ children: [
      new Paragraph('Текст'),
      new Paragraph({ children: [new ImageRun({ data: PNG, transformation: { width: 10, height: 10 }, type: 'png', altText: { name: 'n', description: 'Корабль у причала', title: '' } })] }),
    ] }] });
    const buf = await Packer.toBuffer(doc);
    const parsed = await parseManuscript(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, 'a.docx');
    const chapters = splitManuscript(parsed.units, 'single', parsed.title);
    const { htmls } = await uploadImportedImages('u', 'b', chapters.map((c) => c.html), parsed.images);
    expect(htmls.join('')).toMatch(/<img src="https:\/\/x\/[^"]+" alt="Корабль у причала">/);
  });
});

describe('сообщение о неперенесённых картинках', () => {
  beforeEach(() => sessionStorage.clear());

  it('сохраняется для своей книги и пропадает после закрытия', () => {
    saveImportNotice('b1', 137);
    expect(readImportNotice('b1')).toBe('При импорте не перенеслось картинок: 137. Сверьте книгу с исходным файлом.');
    expect(readImportNotice('b2')).toBeNull();
    clearImportNotice('b1');
    expect(readImportNotice('b1')).toBeNull();
  });

  it('если перенеслось всё, сообщения нет', () => {
    saveImportNotice('b1', 0);
    expect(readImportNotice('b1')).toBeNull();
  });
});
