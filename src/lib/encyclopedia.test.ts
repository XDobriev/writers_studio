import { describe, it, expect, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {}, storagePathFromPublicUrl: () => null }));

import {
  articleCategories, filterArticles, findArticleByTitle, isBlankArticle, resolveCategory, type Article,
} from './encyclopedia';

const a = (title: string, patch: Partial<Article> = {}): Article => ({
  id: title, book_id: 'b', user_id: 'u', title, aliases: [], category: null, body: '', match_lowercase: true,
  created_at: '', updated_at: '', ...patch,
});
const titles = (list: Article[]) => list.map((x) => x.title);

describe('категории называет автор', () => {
  it('другой регистр, пробелы и ё не заводят вторую категорию', () => {
    expect(resolveCategory('  улика ', ['Улика'])).toBe('Улика');
    expect(resolveCategory('актеры', ['Актёры'])).toBe('Актёры');
  });
  it('новая категория остаётся словом автора, лишние пробелы схлопнуты', () => {
    expect(resolveCategory('Семейные   рецепты', [])).toBe('Семейные рецепты');
  });
  it('пустая строка — статья без категории', () => {
    expect(resolveCategory('   ', ['Улика'])).toBeNull();
  });
  it('длинная категория обрезается до 40 знаков без хвостового пробела', () => {
    expect(resolveCategory(`${'а'.repeat(39)} бв`, [])).toBe('а'.repeat(39));
  });
  it('список категорий без повторов, по алфавиту', () => {
    const list = [a('1', { category: 'Улики' }), a('2', { category: 'Архив' }), a('3', { category: 'Улики' }), a('4')];
    expect(articleCategories(list)).toEqual(['Архив', 'Улики']);
  });
});

describe('список статей', () => {
  it('идёт по алфавиту, ё рядом с е, статья без названия — в начале', () => {
    expect(titles(filterArticles([a('Ёлка'), a('Билет'), a(''), a('Дом')], '', { kind: 'all' }))).toEqual(['', 'Билет', 'Дом', 'Ёлка']);
  });
  it('числа в названиях идут по величине', () => {
    expect(titles(filterArticles([a('Опись 10'), a('Опись 2')], '', { kind: 'all' }))).toEqual(['Опись 2', 'Опись 10']);
  });
  it('ищет по названию, другим названиям и описанию без учёта регистра и ё', () => {
    const list = [a('Папка', { aliases: ['дело Лунина'] }), a('Чай', { body: 'Пьют в шесть у самовара' }), a('Орёл')];
    expect(titles(filterArticles(list, 'лунин', { kind: 'all' }))).toEqual(['Папка']);
    expect(titles(filterArticles(list, 'САМОВАР', { kind: 'all' }))).toEqual(['Чай']);
    expect(titles(filterArticles(list, ' орел ', { kind: 'all' }))).toEqual(['Орёл']);
  });
  it('фильтрует по категории и по её отсутствию', () => {
    const list = [a('Папка', { category: 'Улики' }), a('Дом')];
    expect(titles(filterArticles(list, '', { kind: 'none' }))).toEqual(['Дом']);
    expect(titles(filterArticles(list, '', { kind: 'named', name: 'Улики' }))).toEqual(['Папка']);
  });
});

describe('findArticleByTitle', () => {
  it('узнаёт статью по названию и другому названию', () => {
    const list = [a('Синяя папка', { aliases: ['Дело без номера'] })];
    expect(findArticleByTitle(list, ' синяя  папка ')?.title).toBe('Синяя папка');
    expect(findArticleByTitle(list, 'дело без номера')?.title).toBe('Синяя папка');
    expect(findArticleByTitle(list, 'папка')).toBeUndefined();
  });
  it('пустое название ничего не находит', () => {
    expect(findArticleByTitle([a('')], ' ')).toBeUndefined();
  });
});

describe('isBlankArticle', () => {
  it('пустая — только если автор ничего не написал', () => {
    expect(isBlankArticle(a(' '))).toBe(true);
    expect(isBlankArticle(a('', { match_lowercase: false }))).toBe(true);
    expect(isBlankArticle(a('', { category: 'Улики' }))).toBe(false);
    expect(isBlankArticle(a('', { body: 'х' }))).toBe(false);
    expect(isBlankArticle(a('', { aliases: ['х'] }))).toBe(false);
  });
});
