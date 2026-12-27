import { describe, it, expect } from 'vitest';
import { connectionGeometry, fitPlaces, labelsCollide, pinLabel, riverBowSign } from './mapGeometry';

describe('connectionGeometry', () => {
  it('дорога — прямая линия, середина посередине', () => {
    const g = connectionGeometry({ id: 'a', style: 'road' }, 0, 0, 100, 0);
    expect(g.d).toBe('M0,0 L100,0');
    expect(g.midX).toBe(50);
    expect(g.midY).toBe(0);
  });

  it('река — квадратичная кривая с изгибом, стабильным по id', () => {
    const g = connectionGeometry({ id: 'river-1', style: 'river' }, 0, 0, 100, 0);
    const bow = Math.min(100 * 0.22, 60) * riverBowSign('river-1');
    expect(g.d).toBe(`M0,0 Q50,${bow} 100,0`);
    // точка кривой при t=0.5 — половина отклонения контрольной точки
    expect(g.midY).toBeCloseTo(bow / 2);
    expect(connectionGeometry({ id: 'river-1', style: 'river' }, 0, 0, 100, 0).d).toBe(g.d);
  });

  it('подпись пина обрезается так же, как на холсте', () => {
    expect(pinLabel('Короткое')).toBe('Короткое');
    expect(pinLabel('Очень длинное название города')).toBe('Очень длинное н…');
  });
});

describe('fitPlaces: карта для чтения на телефоне', () => {
  const places = [{ x: 0.43, y: 0.2, name: 'Терея' }, { x: 0.57, y: 0.76, name: 'Серая Цапля' }];

  it.each([[320, 161], [320, 275], [390, 445], [667, 198]])('в поле %i×%i видны все места с названиями', (width, height) => {
    const { scale, x, y } = fitPlaces(places, width, height)!;
    for (const p of places) {
      const px = x + p.x * 1600 * scale, py = y + p.y * 900 * scale;
      const half = p.name.length * 12 * 0.29;
      expect(px - half).toBeGreaterThanOrEqual(0);
      expect(px + half).toBeLessThanOrEqual(width);
      expect(py - 16 * scale).toBeGreaterThanOrEqual(0);
      expect(py + 17 * scale + 12).toBeLessThanOrEqual(height);
    }
  });

  it('на большом экране карта не крупнее обычного, а одно место стоит посередине', () => {
    const { scale, x } = fitPlaces([places[0]], 600, 900)!;
    expect(scale).toBe(1);
    expect(x + places[0].x * 1600).toBeCloseTo(300);
  });

  it('без мест вписывать нечего', () => {
    expect(fitPlaces([], 320, 300)).toBeNull();
  });
});

describe('labelsCollide', () => {
  const name = { text: 'Сольва', x: 100, y: 100, size: 10 };
  it('ловит подпись, которая ложится на название', () => {
    expect(labelsCollide({ text: 'Северный тракт', x: 145, y: 104, size: 10 }, name)).toBe(true);
  });
  it('пропускает подпись рядом и строкой ниже', () => {
    expect(labelsCollide({ text: 'Северный тракт', x: 165, y: 104, size: 10 }, name)).toBe(false);
    expect(labelsCollide({ text: 'Северный тракт', x: 145, y: 116, size: 10 }, name)).toBe(false);
  });
});
