'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

/** Adónde se puede soltar: una zona del diagrama (0 a 7), un lugar de la bandeja o la bandeja entera (cuando está vacía). */
export type DropTarget = number | 'tray' | `slot:${number}`;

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
 * Si el punto está sobre la bandeja: el lugar de la grilla (desde 0) o, sin grilla, la bandeja entera. Se calcula con las
 * medidas de la grilla y no con lo que hay bajo el cursor: las casillas que se deslizan no tienen que cambiar el destino.
 */
function trayTarget(id: string, x: number, y: number): DropTarget | null {
  const tray = document.querySelector<HTMLElement>('[data-venn-tray]');
  if (!tray) return null;
  const box = tray.getBoundingClientRect();
  const style = getComputedStyle(tray);
  // El margen de abajo es donde van los nombres de la última fila.
  if (x < box.left || x > box.right || y < box.top || y > box.bottom + (parseFloat(style.marginBottom) || 0)) return null;
  const items = [...tray.querySelectorAll<HTMLElement>('[data-tray-item]')];
  if (items.length === 0) return 'tray';
  const columns = style.gridTemplateColumns.split(' ').length;
  const column = Math.min(columns - 1, Math.max(0, Math.floor((x - box.left) / (items[0].offsetWidth + (parseFloat(style.columnGap) || 0)))));
  const row = Math.max(0, Math.floor((y - box.top) / (items[0].offsetHeight + (parseFloat(style.rowGap) || 0))));
  // El último lugar: el que ya ocupa si está en la bandeja, o uno nuevo al final si viene del diagrama.
  const last = items.length - (items.some((item) => item.dataset.trayItem === id) ? 1 : 0);
  return `slot:${Math.min(last, row * columns + column)}`;
}

/**
 * Arrastrar con el mouse en el Venn: de la bandeja a una zona, de una zona a otra, de una zona a la bandeja y, dentro de la
 * bandeja, para acomodarlos. Solo mouse
 * (`pointerType === 'mouse'`): con el dedo y con el teclado se sigue jugando tocando. Un clic sin mover no es un arrastre.
 * Escape, soltar afuera o perder el puntero devuelven lo agarrado a su lugar.
 *
 * Quien lo usa pone `grab(id, from)` en el `onPointerDown` de lo que se puede agarrar, marca los destinos con `data-zone` (0 a 7),
 * `data-venn-tray` y `data-tray-item` (el id de cada uno de la bandeja, hijos directos de la grilla), dibuja `dragging` bajo el cursor con `ghostRef` y llama a `consumeClick()` al comienzo de cada `onClick`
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
        const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-zone]');
        const found: DropTarget | null = zone?.dataset.zone !== undefined ? Number(zone.dataset.zone) : trayTarget(id, x, y);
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
