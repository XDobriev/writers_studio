// Импорт TXT и Markdown: определение кодировки и преобразование в HTML.
// Markdown — свой небольшой парсер (заголовки, абзацы, курсив/жирный, списки, цитаты,
// разделители): полноценный CommonMark (marked/markdown-it) тянет лишний вес ради
// подмножества, которое реально встречается в рукописях.

import { OWN_EXPORT_MARK } from './exportModel';

/** UTF-8 (с BOM или без), UTF-16 по BOM, иначе windows-1251 — типичная кодировка старых русских TXT. */
export function decodeText(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1251').decode(b);
  }
}

export function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function splitLines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').replace(/\u2028|\u2029/g, '\n').split('\n');
}

/**
 * Два стиля TXT: «строка = абзац» (большинство русских файлов) и «жёсткий перенос
 * по ~70 символов, абзацы через пустую строку» (Gutenberg). Второй узнаём по тому,
 * что блоки между пустыми строками — многострочные, а строки короткие и ровные.
 */
function isHardWrapped(lines: string[]): boolean {
  const blocks: number[] = [];
  let cur = 0;
  for (const l of lines) {
    if (l.trim()) cur++;
    else if (cur) { blocks.push(cur); cur = 0; }
  }
  if (cur) blocks.push(cur);
  if (blocks.length < 2) return false;
  const multi = blocks.filter((n) => n > 1).length;
  const lens = lines.filter((l) => l.trim()).map((l) => l.trim().length).sort((a, b) => a - b);
  const p90 = lens[Math.floor(lens.length * 0.9)] ?? 0;
  return multi / blocks.length > 0.5 && p90 <= 100;
}

/** Заголовок так, как его пишет TXT-экспорт Студии: строка и под ней черта «─» той же длины. */
function isRuledTitle(lines: string[], i: number): boolean {
  const title = lines[i] ?? '';
  const rule = lines[i + 1] ?? '';
  return !!title.trim() && rule.length === Math.max(3, title.length) && /^─+$/.test(rule)
    && !lines[i - 1]?.trim() && !lines[i + 2]?.trim();
}

/**
 * TXT → HTML: абзацы <p>, пустые строки сохраняются как пустой абзац (возможный разрыв сцены).
 * Файл собственного экспорта никогда не «с жёстким переносом»: в нём строка стиха — это строка,
 * а склеивать их по эвристике нельзя (B-40).
 */
export function txtToHtml(text: string, opts: { ownExport?: boolean } = {}): string {
  const lines = splitLines(text);
  const headings = new Set(lines.map((_, i) => i).filter((i) => isRuledTitle(lines, i)));
  const heading = (i: number) => `<h2>${escapeText(lines[i].trim())}</h2>`;
  const out: string[] = [];
  if (!opts.ownExport && isHardWrapped(lines.map((l, i) => (headings.has(i) || headings.has(i - 1) ? '' : l)))) {
    let para: string[] = [];
    const flush = () => {
      if (para.length) out.push(`<p>${escapeText(para.join(' '))}</p>`);
      para = [];
    };
    for (let i = 0; i < lines.length; i++) {
      if (headings.has(i)) { flush(); out.push(heading(i++)); }
      else if (lines[i].trim()) para.push(lines[i].trim());
      else flush();
    }
    flush();
    return out.join('');
  }
  for (let i = 0; i < lines.length; i++) {
    if (headings.has(i)) { out.push(heading(i++)); continue; }
    const t = lines[i].trim();
    out.push(t ? `<p>${escapeText(t)}</p>` : '<p></p>');
  }
  return out.join('');
}

export interface TextHeader {
  title: string | null;
  author: string | null;
  /** Текст без шапки. */
  body: string;
  ownExport: boolean;
}

const MD_ESCAPE_RE = /\\([\\*_`[\]#])/g;

/**
 * Шапка своего экспорта (название, «Автор:», «Жанр:») — это сведения о книге, а не глава.
 * TXT узнаём по заголовкам с чертой, Markdown — по комментарию-метке.
 */
export function readOwnHeader(text: string, format: 'txt' | 'md'): TextHeader {
  const lines = splitLines(text);
  const plain: TextHeader = { title: null, author: null, body: text, ownExport: false };
  let title: string | null = null;
  let author: string | null = null;
  let end = 0;
  if (format === 'txt') {
    const first = lines.findIndex((_, i) => isRuledTitle(lines, i));
    if (first < 0) return plain;
    const header = lines.slice(0, first).map((l) => l.trim()).filter(Boolean);
    if (!header.length || header.length > 3 || !header.slice(1).every((l) => /^(Автор|Жанр): /.test(l))) {
      return { ...plain, ownExport: true };
    }
    title = header[0];
    author = header.find((l) => l.startsWith('Автор: '))?.slice('Автор: '.length) ?? null;
    end = first;
  } else {
    if (!lines.some((l) => l.trim() === `<!-- ${OWN_EXPORT_MARK} -->`)) return plain;
    const heading = lines[0]?.match(/^# (.+)$/);
    if (!heading) return { ...plain, ownExport: true };
    title = heading[1].replace(MD_ESCAPE_RE, '$1').trim();
    for (end = 1; end < lines.length; end++) {
      const line = lines[end].trim();
      const meta = line.match(/^\*(Автор|Жанр): (.*)\*$/);
      if (meta?.[1] === 'Автор') author = meta[2].replace(MD_ESCAPE_RE, '$1').trim();
      if (line && !meta) break;
    }
  }
  return { title, author, body: lines.slice(end).join('\n'), ownExport: true };
}

// ─── Markdown ─────────────────────────────────────────────────────────────────

function mdInline(src: string): string {
  // Экранированные символы прячем от разметки.
  const escapes: string[] = [];
  const hide = (text: string) => `\u0000${escapes.push(text) - 1}\u0000`;
  let s = src.replace(/\\([\\`*_{}[\]()#+\-.!~<>])/g, (_, c: string) => hide(c));
  // Внутри кода разметки нет: набранный там «<sup>» остаётся текстом.
  s = s.replace(/`([^`]+)`/g, (_, code: string) => hide(code.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => escapes[Number(i)])));
  s = escapeText(s);
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  s = s.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^\p{L}\p{N}_])__([^_]+?)__(?=$|[^\p{L}\p{N}_])/gu, '$1<strong>$2</strong>');
  s = s.replace(/\*([^*\s][^*]*?)\*/g, '<em>$1</em>');
  s = s.replace(/(^|[^\p{L}\p{N}_])_([^_\s][^_]*?)_(?=$|[^\p{L}\p{N}_])/gu, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+?)~~/g, '<s>$1</s>');
  // Индексы: в Markdown для них нет своего знака, экспорт пишет их HTML-тегами.
  s = s.replace(/&lt;(su[bp])&gt;([\s\S]*?)&lt;\/\1&gt;/g, '<$1>$2</$1>');
   
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => escapeText(escapes[Number(i)]));
}

const HR_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

/** «- Привет, - сказал он.» — диалог через дефис, а не пункт списка. */
function isDialogueLine(rest: string): boolean {
  return /\s[-–—]\s/.test(rest);
}

interface MdState { lines: string[]; i: number; paragraphsByLine: boolean }

function parseMdBlocks(st: MdState, stopIndent = -1): string {
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (!para.length) return;
    const html = para
      .map((l, idx) => mdInline(l.replace(/\s+$/, '')) + (idx < para.length - 1 ? (/(\s{2,}|\\)$/.test(l) ? '<br>' : ' ') : ''))
      .join('')
      .replace(/\\<br>/g, '<br>');
    out.push(`<p>${html.trim()}</p>`);
    para = [];
  };
  while (st.i < st.lines.length) {
    const line = st.lines[st.i];
    const trimmed = line.trim();
    if (stopIndent >= 0 && trimmed && (line.length - line.trimStart().length) <= stopIndent && !LIST_RE.test(line)) break;
    if (!trimmed) { flush(); st.i++; if (st.paragraphsByLine) out.push('<p></p>'); continue; }
    if (/^<!--.*-->$/.test(trimmed)) { flush(); st.i++; continue; }
    if (/^```/.test(trimmed)) {
      flush();
      st.i++;
      const code: string[] = [];
      while (st.i < st.lines.length && !/^```/.test(st.lines[st.i].trim())) code.push(st.lines[st.i++]);
      st.i++;
      out.push(`<p>${code.map(escapeText).join('<br>')}</p>`);
      continue;
    }
    // Закрывающие «#» бывают только после пробела: «# Язык C#» — это заголовок «Язык C#».
    const h = trimmed.match(/^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/);
    if (h) { flush(); out.push(`<h${h[1].length}>${mdInline(h[2])}</h${h[1].length}>`); st.i++; continue; }
    const next = st.lines[st.i + 1]?.trim() ?? '';
    if (para.length === 0 && /^=+$/.test(next)) { out.push(`<h1>${mdInline(trimmed)}</h1>`); st.i += 2; continue; }
    if (para.length === 0 && /^-+$/.test(next) && next.length >= 2 && !HR_RE.test(trimmed)) {
      out.push(`<h2>${mdInline(trimmed)}</h2>`); st.i += 2; continue;
    }
    if (HR_RE.test(trimmed)) { flush(); out.push('<hr>'); st.i++; continue; }
    if (trimmed.startsWith('>')) {
      flush();
      const inner: string[] = [];
      while (st.i < st.lines.length && st.lines[st.i].trim().startsWith('>')) {
        inner.push(st.lines[st.i].trim().replace(/^>\s?/, ''));
        st.i++;
      }
      const sub: MdState = { lines: inner, i: 0, paragraphsByLine: st.paragraphsByLine };
      out.push(`<blockquote>${parseMdBlocks(sub)}</blockquote>`);
      continue;
    }
    const li = line.match(LIST_RE);
    if (li && !isDialogueLine(li[3])) {
      flush();
      out.push(parseMdList(st));
      continue;
    }
    if (st.paragraphsByLine) { out.push(`<p>${mdInline(trimmed)}</p>`); st.i++; continue; }
    para.push(line.trim() + (/\s{2,}$/.test(line) ? '  ' : ''));
    st.i++;
  }
  flush();
  return out.join('');
}

function parseMdList(st: MdState): string {
  const first = st.lines[st.i].match(LIST_RE)!;
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const start = ordered ? parseInt(first[2], 10) : 1;
  const items: string[] = [];
  while (st.i < st.lines.length) {
    const m = st.lines[st.i].match(LIST_RE);
    if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered || isDialogueLine(m[3])) break;
    st.i++;
    let body = `<p>${mdInline(m[3])}</p>`;
    // Вложенное: строки с бо́льшим отступом.
    const nested = st.lines[st.i]?.match(LIST_RE);
    if (nested && nested[1].length > indent) body += parseMdList(st);
    items.push(`<li>${body}</li>`);
  }
  const tag = ordered ? 'ol' : 'ul';
  return `<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${items.join('')}</${tag}>`;
}

export function markdownToHtml(text: string): string {
  const lines = splitLines(text);
  const nonEmpty = lines.filter((l) => l.trim()).length;
  const blank = lines.length - nonEmpty;
  // Рукопись без пустых строк между абзацами — «строка = абзац», а не один огромный абзац.
  const paragraphsByLine = nonEmpty > 5 && blank < nonEmpty * 0.1;
  return parseMdBlocks({ lines, i: 0, paragraphsByLine });
}
