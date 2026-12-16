'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useReducedMotion } from '@/components/useReducedMotion';

const DURATION = 200;

/**
 * Cuando los `[data-tray-item]` de `container` cambian de lugar, se deslizan desde donde estaban. El que se está
 * arrastrando (`dragged`) salta sin animar: lo que se ve moverse es lo que va bajo el cursor. Solo con mouse y sin pedido
 * de menos movimiento: con el dedo la bandeja cambia como siempre.
 */
export function useSlide(container: RefObject<HTMLElement | null>, dragged: string | undefined) {
  const reduced = useReducedMotion();
  const places = useRef(new Map<string, { readonly x: number; readonly y: number }>());

  useLayoutEffect(() => {
    const enabled = !reduced && window.matchMedia?.('(pointer: fine)').matches === true;
    const next = new Map<string, { readonly x: number; readonly y: number }>();
    for (const item of container.current?.querySelectorAll<HTMLElement>('[data-tray-item]') ?? []) {
      const id = item.dataset.trayItem ?? '';
      // Lugar en la grilla: no cuenta el desplazamiento de la animación.
      const place = { x: item.offsetLeft, y: item.offsetTop };
      next.set(id, place);
      const before = places.current.get(id);
      if (!enabled || !before || id === dragged || !item.animate || (before.x === place.x && before.y === place.y)) continue;
      // Si venía deslizándose, sale desde donde se lo ve.
      const running = new DOMMatrixReadOnly(getComputedStyle(item).transform);
      item.getAnimations().forEach((animation) => animation.cancel());
      item.animate(
        [{ transform: `translate(${before.x - place.x + running.m41}px, ${before.y - place.y + running.m42}px)` }, { transform: 'none' }],
        { duration: DURATION, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
      );
    }
    places.current = next;
  });
}
