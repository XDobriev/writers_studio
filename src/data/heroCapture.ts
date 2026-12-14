// Пишет scripts/capture-hero.mjs — не править руками.
export interface HeroShot {
  src: string;
  /** CSS-пиксели кадра; сама картинка вдвое плотнее. */
  width: number;
  height: number;
  /** Первое упоминание героя в кадре. */
  name: { x: number; y: number; w: number; h: number };
  /** Левый верхний угол карточки героя. */
  card: { x: number; y: number };
}

export const HERO_CAPTURE: { desktop: HeroShot; phone: HeroShot } = {
  "desktop": {
    "src": "/hero/editor-desktop.webp?v=7c7d51d6",
    "width": 1040,
    "height": 825,
    "name": {
      "x": 397.8,
      "y": 374.5,
      "w": 103.8,
      "h": 24
    },
    "card": {
      "x": 511,
      "y": 332
    }
  },
  "phone": {
    "src": "/hero/editor-phone.webp?v=bbe57d4f",
    "width": 390,
    "height": 490,
    "name": {
      "x": 51.8,
      "y": 127.8,
      "w": 104.4,
      "h": 24
    },
    "card": {
      "x": 96,
      "y": 160
    }
  }
};
