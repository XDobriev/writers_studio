import { createRepository, isAlreadyCreated } from './repository';
import type { Tables } from './database.types';
import { supabase } from './supabase';
import { updateKeepingForeignText } from './foreignText';
import type { SeenText } from './longText';

/** Статья энциклопедии книги. Категорию называет автор, готового списка нет. */
export type Article = Tables<'encyclopedia_articles'>;
export type ArticlePatch = Partial<Pick<Article, 'title' | 'aliases' | 'category' | 'body' | 'match_lowercase'>>;
export type ArticlePayload = Required<ArticlePatch> & { id: string };

export type CategoryFilter = { kind: 'all' } | { kind: 'none' } | { kind: 'named'; name: string };

export const ARTICLE_TITLE_MAX = 200;
export const CATEGORY_MAX = 40;

const repo = createRepository<Article>('encyclopedia_articles');

export function fetchArticles(bookId: string): Promise<Article[]> {
  return repo.list(bookId);
}

export async function createArticle(bookId: string, userId: string, payload: ArticlePayload): Promise<Article> {
  try {
    return await repo.create(bookId, userId, payload);
  } catch (err) {
    // Повтор после офлайн-создания: запись с этим id уже дошла.
    if (!(await isAlreadyCreated('encyclopedia_articles', payload.id, err))) throw err;
    const { id, ...patch } = payload;
    return updateArticle(id, patch);
  }
}

export function updateArticle(id: string, patch: ArticlePatch, seen?: SeenText): Promise<Article> {
  return updateKeepingForeignText(repo, 'encyclopedia_articles', id, patch, seen);
}

/** Категория сразу у всех её статей: сбой посреди отдельных запросов разделил бы её надвое (B-77). */
export async function renameCategory(bookId: string, from: string, to: string): Promise<void> {
  const { error } = await supabase
    .from('encyclopedia_articles')
    .update({ category: to })
    .eq('book_id', bookId)
    .eq('category', from);
  if (error) throw error;
}

export function deleteArticle(id: string): Promise<void> {
  return repo.delete(id);
}

const fold = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase().replace(/ё/g, 'е');
const byAlphabet = (x: string, y: string) => x.localeCompare(y, 'ru', { numeric: true });

/** Категории книги без повторов, по алфавиту. */
export function articleCategories(articles: Pick<Article, 'category'>[]): string[] {
  return [...new Set(articles.flatMap((a) => (a.category ? [a.category] : [])))].sort(byAlphabet);
}

/** Что записать из поля категории: уже существующую, если отличие только в регистре, пробелах или ё. */
export function resolveCategory(input: string, existing: string[]): string | null {
  const clean = input.trim().replace(/\s+/g, ' ').slice(0, CATEGORY_MAX).trim();
  if (!clean) return null;
  return existing.find((c) => fold(c) === fold(clean)) ?? clean;
}

function inCategory(article: Article, filter: CategoryFilter): boolean {
  if (filter.kind === 'all') return true;
  return filter.kind === 'none' ? !article.category : article.category === filter.name;
}

/** Статьи под поиском и фильтром, по алфавиту. */
export function filterArticles(articles: Article[], query: string, filter: CategoryFilter): Article[] {
  const q = fold(query);
  return articles
    .filter((a) => inCategory(a, filter))
    .filter((a) => !q || [a.title, ...a.aliases, a.body].some((text) => fold(text).includes(q)))
    .sort((x, y) => byAlphabet(x.title, y.title) || x.id.localeCompare(y.id));
}

export function findArticleByTitle(articles: Article[], title: string): Article | undefined {
  const wanted = fold(title);
  return wanted ? articles.find((a) => [a.title, ...a.aliases].some((t) => fold(t) === wanted)) : undefined;
}

/** Автор ничего не написал: такую статью можно убрать молча. */
export function isBlankArticle(a: Article): boolean {
  return !a.title.trim() && a.aliases.length === 0 && !a.category && !a.body.trim();
}
