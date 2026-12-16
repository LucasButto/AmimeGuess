'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

/** Adónde se puede soltar: una zona del diagrama (0 a 7) o la bandeja. */
export type DropTarget = number | 'tray';

export interface Dragging {
  readonly id: string;
  /** De dónde sale: la bandeja o una zona. */
  readonly from: DropTarget;
  /** Lo que mide lo que se agarró (para dibujarlo igual de grande bajo el cursor). */
  readonly width: number;
  readonly height: number;
}

interface Options {
  enabled: boolean;
  /** Si `id` se puede soltar sobre `target` (falso en un lugar fijo, donde ya estaba, etc.). */
  accepts: (id: string, target: DropTarget) => boolean;
  onDrop: (id: string, target: DropTarget) => void;
}

/** Lo que hay que mover el mouse con el botón apretado para que se tome como arrastre y no como un clic. */
const THRESHOLD = 5;

/**
 * Arrastrar con el mouse en el Venn: de la bandeja a una zona, de una zona a otra y de una zona a la bandeja. Solo mouse
 * (`pointerType === 'mouse'`): con el dedo y con el teclado se sigue jugando tocando. Un clic sin mover no es un arrastre.
 * Escape, soltar afuera o perder el puntero devuelven lo agarrado a su lugar.
 *
 * Quien lo usa pone `grab(id, from)` en el `onPointerDown` de lo que se puede agarrar, marca los destinos con `data-zone` (0 a 7) y
 * `data-venn-tray`, dibuja `dragging` bajo el cursor con `ghostRef` y llama a `consumeClick()` al comienzo de cada `onClick`
 * (el que sigue a soltar sobre el mismo elemento no cuenta).
 */
export function useVennDrag({ enabled, accepts, onDrop }: Options) {
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [over, setOver] = useState<DropTarget | null>(null);
  const latest = useRef({ enabled, accepts, onDrop });
  useEffect(() => {
    latest.current = { enabled, accepts, onDrop };
  });
  const ghost = useRef<HTMLElement | null>(null);
  const position = useRef({ x: 0, y: 0 });
  const justDragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);

  const moveGhost = () => {
    ghost.current?.style.setProperty('--ghost-x', `${position.current.x}px`);
    ghost.current?.style.setProperty('--ghost-y', `${position.current.y}px`);
  };
  // Al montarse, el elemento que sigue al cursor ya tiene su lugar: no aparece un instante en una esquina.
  const ghostRef = useCallback((element: HTMLElement | null) => {
    ghost.current = element;
    if (element) {
      element.style.setProperty('--ghost-x', `${position.current.x}px`);
      element.style.setProperty('--ghost-y', `${position.current.y}px`);
    }
  }, []);

  useEffect(() => () => stop.current?.(), []);

  const grab = useCallback(
    (id: string, from: DropTarget) => (event: ReactPointerEvent<HTMLElement>) => {
      if (!latest.current.enabled || event.pointerType !== 'mouse' || event.button !== 0) return;
      stop.current?.();
      const box = event.currentTarget.getBoundingClientRect();
      const origin = { x: event.clientX, y: event.clientY };
      const pointerId = event.pointerId;
      let active = false;
      let target: DropTarget | null = null;

      const targetAt = (x: number, y: number): DropTarget | null => {
        const element = document.elementFromPoint(x, y);
        const zone = element?.closest<HTMLElement>('[data-zone]');
        const found: DropTarget | null = zone?.dataset.zone !== undefined ? Number(zone.dataset.zone) : element?.closest('[data-venn-tray]') ? 'tray' : null;
        return found !== null && latest.current.accepts(id, found) ? found : null;
      };
      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== pointerId) return;
        position.current = { x: move.clientX, y: move.clientY };
        if (!active) {
          if (Math.hypot(move.clientX - origin.x, move.clientY - origin.y) < THRESHOLD) return;
          active = true;
          setDragging({ id, from, width: box.width, height: box.height });
        }
        moveGhost();
        const next = targetAt(move.clientX, move.clientY);
        if (next !== target) {
          target = next;
          setOver(next);
        }
      };
      const finish = (cancelled: boolean) => {
        stop.current = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey, true);
        if (!active) return;
        // Soltar sobre el mismo botón agarrado dispara un clic: ese no cuenta. Vale hasta el próximo toque o tecla (con Escape, el
        // botón se suelta mucho después).
        justDragged.current = true;
        const forget = () => {
          justDragged.current = false;
          window.removeEventListener('pointerdown', forget, true);
          window.removeEventListener('keydown', forget, true);
        };
        window.addEventListener('pointerdown', forget, true);
        window.addEventListener('keydown', forget, true);
        setDragging(null);
        setOver(null);
        if (!cancelled && target !== null) latest.current.onDrop(id, target);
      };
      const onUp = (up: PointerEvent) => {
        if (up.pointerId === pointerId) finish(false);
      };
      const onCancel = (cancel: PointerEvent) => {
        if (cancel.pointerId === pointerId) finish(true);
      };
      const onKey = (key: KeyboardEvent) => {
        if (key.key !== 'Escape') return;
        key.preventDefault();
        key.stopPropagation();
        finish(true);
      };
      stop.current = () => finish(true);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
    },
    [],
  );

  const consumeClick = useCallback(() => {
    const was = justDragged.current;
    justDragged.current = false;
    return was;
  }, []);

  return { dragging, over, grab, ghostRef, consumeClick };
}
