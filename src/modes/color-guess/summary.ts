// La cuenta del resultado final: la misma del modo Estadísticas (`resultFrame`), con una ronda por paso. El promedio sube
// a medida que cada ronda suma lo suyo.

import { RESULT_FILL_MS, RESULT_STEP_MS, resultFrame } from '../stat-builder/result';
import { averageOf, ROUNDS } from './logic';

/** Lo que dura la cuenta entera. */
export const SUMMARY_MS = (ROUNDS - 1) * RESULT_STEP_MS + RESULT_FILL_MS;
/** Cuánto más se queda a la vista antes de que el marco muestre su resumen (baja la página o abre la hoja). */
export const SUMMARY_READ_MS = SUMMARY_MS + 2000;

/** Los puntajes y el promedio que se ven a los `elapsed` milisegundos. Una ronda sin jugar vale 0. */
export function summaryFrame(elapsed: number, scores: readonly number[]) {
  // En centésimos: la cuenta de Estadísticas trabaja con enteros.
  const frame = resultFrame(elapsed, Array.from({ length: ROUNDS }, (_, index) => Math.round((scores[index] ?? 0) * 100)));
  const shown = frame.values.map((value) => value / 100);
  return { scores: shown, average: averageOf(shown), done: frame.done };
}
