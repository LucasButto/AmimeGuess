import { describe, expect, it } from 'vitest';
import { linePixels } from './lines';

/** Imagen RGBA a partir de una lista de píxeles `[r, g, b, a]`. */
function rgba(pixels: readonly (readonly [number, number, number, number])[]): Uint8ClampedArray {
  return Uint8ClampedArray.from(pixels.flat());
}

const maroon = [126, 50, 46, 255] as const;
const brightRed = [230, 70, 60, 255] as const;
const hole = [0, 0, 0, 0] as const;
const white = [255, 255, 255, 255] as const;
const off = [0, 0, 0, 255] as const;

describe('trazos pegados a la zona', () => {
  // 3 × 3 con la zona en el centro: arriba un trazo, a la derecha un color vivo, abajo transparente, a la izquierda un trazo
  // y en una esquina (no toca en cruz) otro oscuro.
  const image = rgba([maroon, maroon, white, maroon, white, brightRed, white, hole, white]);
  const mask = rgba([off, off, off, off, white, off, off, off, off]);

  it('devuelve en gris solo los oscuros, opacos y pegados en cruz', () => {
    const { offsets, grays } = linePixels(image, mask, 3);
    expect([...offsets]).toEqual([1 * 4, 3 * 4]);
    // (0,299 · 126 + 0,587 · 50 + 0,114 · 46) · 0,65
    expect([...grays]).toEqual([47, 47]);
  });

  it('sin zona pintada no devuelve nada', () => {
    expect(linePixels(image, rgba(Array.from({ length: 9 }, () => off)), 3).offsets).toHaveLength(0);
  });
});
