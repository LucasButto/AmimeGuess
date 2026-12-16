// Con qué se elige el color: las tres barras de siempre o la paleta (un cuadro de saturación y brillo con la barra de
// tono). Es una preferencia de la persona, la misma en todas las franquicias; las dos eligen el mismo `Hsv`. Sin React.

import { STORAGE_PREFIX, type StorageLike } from '@/engine/storage';
import type { Hsv } from './types';

export type Picker = 'bars' | 'palette';
export const DEFAULT_PICKER: Picker = 'bars';
export const PICKER_KEY = `${STORAGE_PREFIX}:color-picker`;

export function readPicker(storage: StorageLike | null): Picker {
  try {
    return storage?.getItem(PICKER_KEY) === 'palette' ? 'palette' : DEFAULT_PICKER;
  } catch {
    return DEFAULT_PICKER;
  }
}

export function writePicker(storage: StorageLike | null, picker: Picker): void {
  try {
    storage?.setItem(PICKER_KEY, picker);
  } catch {
    // Preferencia opcional.
  }
}

const percent = (value: number) => Math.min(100, Math.max(0, Math.round(value * 100)));

/** Lo que elige un punto del cuadro, en fracciones desde arriba a la izquierda: saturación a lo ancho y brillo de abajo hacia arriba. */
export function pointToPick(x: number, y: number): Pick<Hsv, 's' | 'v'> {
  return { s: percent(x), v: percent(1 - y) };
}

/** Las flechas mueven el punto por el cuadro, de a 1 (o de a 10 con Mayúsculas); otra tecla devuelve `null`. */
export function keyToPick({ s, v }: Pick<Hsv, 's' | 'v'>, key: string, big: boolean): Pick<Hsv, 's' | 'v'> | null {
  const step = big ? 0.1 : 0.01;
  const move = (x: number, y: number) => ({ s: percent(s / 100 + x), v: percent(v / 100 + y) });
  if (key === 'ArrowLeft') return move(-step, 0);
  if (key === 'ArrowRight') return move(step, 0);
  if (key === 'ArrowUp') return move(0, step);
  if (key === 'ArrowDown') return move(0, -step);
  return null;
}
