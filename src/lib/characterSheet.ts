// Анкета персонажа без вида и без Supabase: страница /anketa-personazha открыта всем.
import { CHARACTER_QUESTIONS } from '../data/characterQuestions';
import { ROLE_LABELS, type CharacterRole } from './characterRoles';

export type HeroField =
  'appearance' | 'personality' | 'interior_life' | 'exterior_life' | 'gap' | 'backstory' | 'quote';

export type HeroSheet = { name: string; age: string; role: CharacterRole } & Record<HeroField, string>;

export const EMPTY_SHEET: HeroSheet = {
  name: '', age: '', role: 'protagonist',
  appearance: '', personality: '', interior_life: '', exterior_life: '', gap: '', backstory: '', quote: '',
};

/** Человек уже завёл своего героя: пример больше не показываем. */
export function isStarted(sheet: HeroSheet): boolean {
  return (Object.keys(EMPTY_SHEET) as (keyof HeroSheet)[]).some((key) => sheet[key].trim() !== EMPTY_SHEET[key]);
}

/** Из Word приходят мягкий перенос строки (\v) и служебные знаки: с ними не открывается DOCX, а база не принимает \0. */
export function cleanAnswer(text: string): string {
  return text.replace(/\r\n?|\u000B|\u2028/g, '\n').replace(/[\u0000-\u0008\u000C\u000E-\u001F]/g, '');
}

/** Возраст в карточке хранится числом: «25 лет» превращается в 25, «25–30» тоже, «1 200» в 1200. */
export function cleanAge(text: string): string {
  return (text.match(/\d+(?:\s\d{3}(?!\d))*/)?.[0] ?? '').replace(/\s/g, '').slice(0, 6);
}

/** Заполненные строки анкеты, включая скрытые краткой анкетой. */
export function sheetRows(sheet: HeroSheet): { label: string; value: string }[] {
  return [
    { label: 'Возраст', value: sheet.age.trim() },
    { label: 'Роль', value: ROLE_LABELS[sheet.role] },
    ...CHARACTER_QUESTIONS.map(({ id, label }) => ({ label, value: sheet[id].trim() })),
  ].filter((row) => row.value);
}

/** Незаполненная анкета копируется бланком: только названия полей. */
export function sheetText(sheet: HeroSheet): string {
  const rows = isStarted(sheet)
    ? sheetRows(sheet)
    : ['Возраст', 'Роль', ...CHARACTER_QUESTIONS.map((q) => q.label)].map((label) => ({ label, value: '' }));
  return [{ label: 'Имя', value: sheet.name.trim() }, ...rows].map(({ label, value }) => `${label}: ${value}`.trimEnd()).join('\n');
}

/** Реплика для диалога: без внешних кавычек и тире, с запятой вместо последней точки. */
export function replyLine(quote: string): string {
  const text = quote.trim().replace(/^[«"„“—–\-\s]+|[»"“”\s]+$/g, '');
  if (!text) return '';
  return /[!?…]$|\.{3}$/.test(text) ? text : `${text.replace(/[.,;:]+$/, '')},`;
}

export function heroInitials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase() || '?';
}

export function sheetFileName(sheet: HeroSheet): string {
  const name = sheet.name.trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return name ? `Анкета персонажа. ${name}.docx` : 'Анкета персонажа.docx';
}
