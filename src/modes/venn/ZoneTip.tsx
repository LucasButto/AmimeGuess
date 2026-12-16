'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useSkin } from '@/components/skin/context';
import { regionAt, VIEWBOX } from './geometry';
import { circlesOf } from './logic';
import styles from './ZoneTip.module.scss';

interface ZoneTipProps {
  /** El dibujo: se escucha el mouse sobre él. Cada zona de ubicar lleva `data-zone` (0 a 7). */
  target: RefObject<HTMLElement | null>;
  /** Los nombres de los tres círculos, en el orden A, B, C. */
  names: readonly string[];
  /** Lo que dice la zona de afuera de los tres. */
  outside: string;
  /** Sin cuadro (por ejemplo, mientras se arrastra). */
  disabled?: boolean;
}

/**
 * El cuadrito que nombra la zona al pasar el mouse por el dibujo: el nombre del grupo si es un círculo, y uno debajo del otro
 * si es un cruce de dos o de tres. Solo con mouse (el toque no pasa por encima: ahí están la lista y las letras). Es un aviso
 * visual: los nombres ya los leen los lectores de pantalla en cada zona, por eso no tiene rol.
 */
export function ZoneTip({ target, names, outside, disabled = false }: ZoneTipProps) {
  const { root } = useSkin();
  const tipRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ lines: readonly string[]; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const element = target.current;
    if (!element) return;
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const zone = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-zone]') : null;
      let region: number;
      if (zone?.dataset.zone !== undefined) region = Number(zone.dataset.zone);
      else {
        const box = element.getBoundingClientRect();
        region = regionAt(((event.clientX - box.left) / box.width) * VIEWBOX.width, ((event.clientY - box.top) / box.height) * VIEWBOX.height);
        // Lo vacío de afuera no dice nada; "ninguno" se nombra solo sobre su propio lugar.
        if (region === 0) return setTip(null);
      }
      setTip({ lines: region === 0 ? [outside] : circlesOf(region).map((index) => names[index]), x: event.clientX, y: event.clientY });
    };
    const onLeave = () => setTip(null);
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerleave', onLeave);
    return () => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerleave', onLeave);
    };
  }, [target, names, outside]);

  const shown = disabled ? null : tip;

  // Junto al cursor, y entero dentro de la ventana: del otro lado si no entra.
  useLayoutEffect(() => {
    const element = tipRef.current;
    if (!element || !shown) return;
    const { width, height } = element.getBoundingClientRect();
    const edge = 8;
    const gap = 14;
    const right = document.documentElement.clientWidth - edge;
    const bottom = window.innerHeight - edge;
    const left = shown.x + gap + width > right ? shown.x - gap - width : shown.x + gap;
    const top = shown.y + gap + height > bottom ? shown.y - gap - height : shown.y + gap;
    element.style.translate = `${Math.max(edge, left)}px ${Math.max(edge, top)}px`;
    element.dataset.placed = 'true';
  }, [shown]);

  // Solo se arma con el mouse encima (en el navegador): en el servidor `shown` es siempre nulo.
  const host = root ?? (typeof document === 'undefined' ? null : document.body);
  if (!shown || !host) return null;
  return createPortal(
    <div ref={tipRef} className={styles.tip} aria-hidden="true">
      {shown.lines.map((line) => (
        <span key={line} className={styles.line}>{line}</span>
      ))}
    </div>,
    host,
  );
}
