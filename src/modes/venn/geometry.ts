// El dibujo del Venn: tres círculos en un cuadro de 100 × 96 unidades (el `viewBox` del SVG). Lo comparten el dibujo y el
// cuadro que nombra la zona al pasar el mouse, para que no se desalineen.

import { CIRCLES } from './logic';

export const VIEWBOX = { width: 100, height: 96 } as const;

/** Centro y radio de cada círculo, en unidades del `viewBox`. El índice es el del círculo (A, B, C). */
export const CIRCLE_SHAPES = [
  { cx: 35, cy: 33, r: 30 },
  { cx: 65, cy: 33, r: 30 },
  { cx: 50, cy: 60, r: 30 },
] as const;

/** La zona (un bit por círculo, 0 si no está en ninguno) de un punto del dibujo, en unidades del `viewBox`. */
export function regionAt(x: number, y: number): number {
  let region = 0;
  for (let index = 0; index < CIRCLES; index++) {
    const { cx, cy, r } = CIRCLE_SHAPES[index];
    if ((x - cx) ** 2 + (y - cy) ** 2 <= r ** 2) region |= 1 << index;
  }
  return region;
}
