import { describe, expect, it } from 'vitest';
import { appMisses, WRITING_APPS, type AppNeed } from './writingApps';

const app = (name: string) => WRITING_APPS.find((a) => a.name === name)!;
const misses = (name: string, ...needs: AppNeed[]) => appMisses(app(name), new Set(needs));

describe('сравнение программ', () => {
  it('наша первая и одна, остальные по алфавиту, у каждой чужой программы есть источник', () => {
    expect(WRITING_APPS.filter((a) => a.own)).toEqual([WRITING_APPS[0]]);
    const names = WRITING_APPS.slice(1).map((a) => a.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
    for (const a of WRITING_APPS.slice(1)) expect(a.source, a.name).toMatch(/^https:\/\//);
  });

  it('нам тоже достаётся: без облака и много героев бесплатно мы не умеем', () => {
    expect(misses('Авторская студия', 'local').no).toEqual(['работа без облака']);
    expect(misses('Авторская студия', 'heroes', 'free').no).toEqual(['больше трёх героев бесплатно']);
    expect(misses('Авторская студия', 'heroes')).toEqual({ no: [], unknown: [] });
    expect(misses('Авторская студия', 'free')).toEqual({ no: [], unknown: [] });
  });

  it('условия, верные только по отдельности, вместе не проходят', () => {
    expect(misses('Microsoft Word', 'offline', 'free').no).toEqual(['бесплатно без интернета']);
    expect(misses('yWriter', 'phone', 'free').no).toEqual(['бесплатно на телефоне']);
  });

  it('неподтверждённое не выдаётся за отсутствие', () => {
    expect(misses('Scrivener', 'ru')).toEqual({ no: [], unknown: ['русский интерфейс'] });
    expect(app('Novelist').offline).toBe('Официально не указано');
  });
});
