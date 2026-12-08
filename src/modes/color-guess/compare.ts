// La línea que compara los dos colores al confirmar una ronda. Su posición va de 0 (borde izquierdo) a 1 (borde derecho):
// a la izquierda se ve el color original y a la derecha el elegido.

/** Antes de moverse: en el teléfono, la pantalla baja hasta el resultado mientras tanto. */
export const DELAY_MS = 250;
/** Barrida de izquierda a derecha: del color elegido al original. */
export const SWEEP_MS = 900;
/** Pausa en la derecha, con todo en el color original. */
export const HOLD_MS = 200;
/** Vuelta al medio. */
export const BACK_MS = 600;
export const INTRO_MS = DELAY_MS + SWEEP_MS + HOLD_MS + BACK_MS;
export const MIDDLE = 0.5;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const clampSplit = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Por dónde cortar para que cada lado tenga la mitad de la parte pintada (0 a 1): en el resumen la línea no se mueve, y
 * una parte que está de un solo lado del dibujo igual muestra los dos colores. `offsets` son las posiciones RGBA de los
 * píxeles de la parte en un lienzo de `size` de lado.
 */
export function partMiddle(offsets: ArrayLike<number>, size: number): number {
  if (offsets.length === 0) return MIDDLE;
  const columns = new Uint32Array(size);
  for (let index = 0; index < offsets.length; index++) columns[(offsets[index] / 4) % size]++;
  let seen = columns[0];
  let column = 0;
  while (column < size - 1 && seen < offsets.length / 2) seen += columns[++column];
  return (column + 1) / size;
}

/** Posición de la línea a los `elapsed` milisegundos de confirmar: izquierda → derecha → medio. */
export function introSplit(elapsed: number): number {
  const sweep = elapsed - DELAY_MS;
  if (sweep <= SWEEP_MS) return easeInOut(clampSplit(sweep / SWEEP_MS));
  const back = sweep - SWEEP_MS - HOLD_MS;
  return 1 - (1 - MIDDLE) * easeInOut(clampSplit(back / BACK_MS));
}
