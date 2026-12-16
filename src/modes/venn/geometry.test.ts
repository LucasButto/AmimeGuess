import { describe, expect, it } from 'vitest';
import { CIRCLE_SHAPES, regionAt, VIEWBOX } from './geometry';
import { REGIONS } from './logic';

describe('geometría del Venn', () => {
  it('cada círculo solo, cada cruce, el centro y afuera caen en su zona', () => {
    expect(regionAt(20, 27)).toBe(0b001);
    expect(regionAt(80, 27)).toBe(0b010);
    expect(regionAt(50, 82)).toBe(0b100);
    expect(regionAt(50, 20)).toBe(0b011);
    expect(regionAt(29, 54)).toBe(0b101);
    expect(regionAt(71, 54)).toBe(0b110);
    expect(regionAt(50, 45)).toBe(0b111);
    expect(regionAt(2, 94)).toBe(0);
  });

  it('las ocho zonas existen en el dibujo y los círculos entran en el cuadro', () => {
    const seen = new Set<number>();
    for (let y = 0; y <= VIEWBOX.height; y += 1) for (let x = 0; x <= VIEWBOX.width; x += 1) seen.add(regionAt(x, y));
    expect(seen.size).toBe(REGIONS);
    for (const { cx, cy, r } of CIRCLE_SHAPES) {
      expect(cx - r).toBeGreaterThanOrEqual(0);
      expect(cx + r).toBeLessThanOrEqual(VIEWBOX.width);
      expect(cy - r).toBeGreaterThanOrEqual(0);
      expect(cy + r).toBeLessThanOrEqual(VIEWBOX.height);
    }
  });
});
