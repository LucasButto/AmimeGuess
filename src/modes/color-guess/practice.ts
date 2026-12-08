// Solo desarrollo: `playColor(n)` en la consola pone en el juego las partes del personaje número `n` de la lista, para
// revisar las máscaras jugando. No guarda nada ni cuenta para las estadísticas; `playColor()` vuelve al reto del día.

import { useEffect, useState } from 'react';
import type { Entity } from '@/engine/types';
import { ROUNDS, type DrawnRound } from './logic';
import type { ColorPart } from './types';

declare global {
  interface Window {
    playColor?: (position?: number) => string;
  }
}

/** Las rondas desde la posición `position` (empieza en 1): las partes de ese personaje y, si faltan, las de los que siguen. */
export function practiceRounds(entities: readonly Pick<Entity, 'id'>[], parts: readonly ColorPart[], position: number): DrawnRound[] {
  const rounds: DrawnRound[] = [];
  for (let index = position - 1; index >= 0 && index < entities.length && rounds.length < ROUNDS; index++) {
    const own = parts.filter((part) => part.entity === entities[index].id).sort((a, b) => (a.id < b.id ? -1 : 1));
    rounds.push(...own.map((part) => ({ part, hintOffset: 0.5 })));
  }
  return rounds.slice(0, ROUNDS);
}

export interface Practice {
  /** Cambia en cada llamada, para empezar de cero aunque se repita el número. */
  readonly key: number;
  readonly rounds: readonly DrawnRound[];
}

export function usePractice(entities: readonly Entity[], parts: readonly ColorPart[]): Practice | null {
  const [practice, setPractice] = useState<Practice | null>(null);
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    let key = 0;
    window.playColor = (position) => {
      if (position === undefined) {
        setPractice(null);
        return 'Reto del día';
      }
      const rounds = Number.isInteger(position) ? practiceRounds(entities, parts, position) : [];
      if (rounds.length < ROUNDS) return `No hay ${ROUNDS} partes desde el ${position} (van de 1 a ${entities.length})`;
      setPractice({ key: ++key, rounds });
      const entity = entities[position - 1];
      return `#${position} ${entity.name.es}`;
    };
    return () => {
      delete window.playColor;
    };
  }, [entities, parts]);
  return practice;
}
