// Черновик анкеты персонажа: переживает перезагрузку и вход, на полке из него создаётся герой.
import type { HeroSheet } from './characterSheet';
import { pendingStore } from './pendingStore';

export interface HeroDraft {
  sheet: HeroSheet;
  /** Открыта полная анкета. */
  full: boolean;
  /** Id будущих героя и книги рождаются вместе с черновиком: повтор после сбоя не создаёт вторых. */
  heroId: string;
  bookId: string;
  /** Человек нажал «Сохранить в книгу»: полка должна спросить, куда. */
  saveRequested: boolean;
}

const store = pendingStore<HeroDraft>('avtorstudio-pending-hero', 'hero', 7 * 24 * 60 * 60 * 1000);

export const savePendingHero = store.save;
export const loadPendingHero = store.load;
export const clearPendingHero = store.clear;
export const dropExpiredHero = store.dropExpired;
