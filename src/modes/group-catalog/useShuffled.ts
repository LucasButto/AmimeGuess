'use client';

import { useMemo, useState } from 'react';

/** El orden en que se ven las casillas: el del reto hasta que se toca "Mezclar". Es solo visual: no cambia el reto ni se guarda. */
export function useShuffled(ids: readonly string[]): readonly [readonly string[], () => void] {
  const [order, setOrder] = useState<readonly string[] | null>(null);
  const shown = useMemo(() => (order === null ? ids : [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))]), [order, ids]);
  const shuffle = () => {
    const next = [...ids];
    for (let at = next.length - 1; at > 0; at--) {
      const other = Math.floor(Math.random() * (at + 1));
      [next[at], next[other]] = [next[other], next[at]];
    }
    setOrder(next);
  };
  return [shown, shuffle];
}
