'use client';

import { useState } from 'react';
import { getLocalStorage, STORAGE_PREFIX } from '@/engine/storage';

/** Una elección de la partida (la dificultad, el tamaño) que se recuerda en este navegador. */
export function useStoredOption<T extends string>(key: string, options: readonly T[], initial: T): readonly [T, (value: T) => void] {
  const name = `${STORAGE_PREFIX}:${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = getLocalStorage()?.getItem(name);
      return options.find((option) => option === saved) ?? initial;
    } catch {
      return initial;
    }
  });
  const choose = (next: T) => {
    setValue(next);
    try {
      getLocalStorage()?.setItem(name, next);
    } catch {
      // Sin almacenamiento, la elección dura mientras la página siga abierta.
    }
  };
  return [value, choose];
}

/** La dificultad elegida, desde 0: en la misma clave que los demás modos con dificultad. */
export function useDifficulty(franchise: string, mode: string, total: number): readonly [number, (index: number) => void] {
  const options = Array.from({ length: total }, (_, index) => String(index));
  const [value, choose] = useStoredOption(`level:${franchise}:${mode}`, options, '0');
  return [Number(value), (index) => choose(String(index))];
}
