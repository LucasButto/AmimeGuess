import { describe, expect, it } from 'vitest';
import { clampSplit, DELAY_MS, HOLD_MS, INTRO_MS, introSplit, MIDDLE, partMiddle, SWEEP_MS } from './compare';

describe('partMiddle', () => {
  // Posiciones RGBA de los píxeles (columna, fila) en un lienzo de 10 × 10.
  const offsets = (...pixels: [number, number][]) => pixels.map(([x, y]) => (y * 10 + x) * 4);

  it('corta por la mitad de la parte, no por la mitad del dibujo', () => {
    expect(partMiddle(offsets([6, 0], [7, 0], [8, 0], [9, 0]), 10)).toBe(0.8);
    expect(partMiddle(offsets([0, 0], [1, 1], [2, 2], [3, 3]), 10)).toBe(0.2);
  });

  it('con dos zonas iguales deja una de cada lado', () => {
    expect(partMiddle(offsets([1, 0], [8, 0]), 10)).toBe(0.2);
  });

  it('sin píxeles va al medio', () => {
    expect(partMiddle([], 10)).toBe(MIDDLE);
  });
});

describe('introSplit', () => {
  it('empieza a la izquierda, llega a la derecha y termina en el medio', () => {
    expect(introSplit(0)).toBe(0);
    expect(introSplit(DELAY_MS)).toBe(0);
    expect(introSplit(DELAY_MS + SWEEP_MS / 2)).toBeCloseTo(0.5);
    expect(introSplit(DELAY_MS + SWEEP_MS)).toBe(1);
    expect(introSplit(DELAY_MS + SWEEP_MS + HOLD_MS)).toBe(1);
    expect(introSplit(INTRO_MS)).toBe(MIDDLE);
    expect(introSplit(INTRO_MS + 5000)).toBe(MIDDLE);
  });

  it('no sale del contenedor', () => {
    expect(clampSplit(-0.2)).toBe(0);
    expect(clampSplit(1.4)).toBe(1);
  });
});
