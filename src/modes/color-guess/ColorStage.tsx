'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { es } from '@/i18n/es';
import type { Rgb } from './color';
import { ColorCanvas } from './ColorCanvas';
import styles from './ColorGuessGame.module.scss';
import { clampSplit, INTRO_MS, introSplit } from './compare';

const copy = es.colorGuess;

/** Con el dedo, la línea se agarra recién al moverlo de lado: así bajar la pantalla desde la imagen no la corre. */
const TOUCH_SLOP = 6;
/** A esta distancia de un borde, el rótulo de ese lado se esconde porque ya casi no se ve su color. */
const TAG_ROOM = 0.22;

interface ColorStageProps {
  image: string;
  mask: string;
  /** El color elegido. */
  color: Rgb;
  /** La ronda ya se confirmó: se compara el color elegido con el original. */
  revealed: boolean;
  /** Se acaba de confirmar: la línea barre la imagen antes de quedar en el medio. */
  animate: boolean;
  /** Qué muestra el lienzo, para lectores de pantalla. */
  label: string;
}

/**
 * La imagen de la ronda. Mientras se elige, la parte se pinta entera; al confirmar aparece una línea que se puede mover:
 * a su izquierda queda el color original y a su derecha el elegido.
 */
export function ColorStage({ image, mask, color, revealed, animate, label }: ColorStageProps) {
  const [split, setSplit] = useState(0);
  const frame = useRef(0);
  const stop = useCallback(() => cancelAnimationFrame(frame.current), []);

  useEffect(() => {
    if (!revealed) return;
    // Sin animación (partida recargada o movimiento reducido) la línea aparece directamente en el medio.
    const still = !animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const elapsed = still ? INTRO_MS : now - start;
      setSplit(introSplit(elapsed));
      if (elapsed < INTRO_MS) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return stop;
  }, [revealed, animate, stop]);

  /** Lo que mueve la persona manda: corta la animación. */
  const move = (next: number) => {
    stop();
    setSplit(clampSplit(next));
  };

  return (
    <div className={styles.frame}>
      <ColorCanvas image={image} mask={mask} color={color} split={revealed ? split : null} label={label} />
      {revealed && <CompareBar split={split} onMove={move} />}
    </div>
  );
}

/** La línea que se arrastra sobre la imagen; `tags` escribe en las esquinas cuál es cada color. */
export function CompareBar({ split, onMove, tags = true }: { split: number; onMove: (split: number) => void; tags?: boolean }) {
  const startX = useRef<number | null>(null);
  const dragging = useRef(false);

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0) onMove((event.clientX - box.left) / box.width);
  };

  return (
    <div
      className={styles.compare}
      data-part="compare"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        startX.current = event.clientX;
        dragging.current = event.pointerType !== 'touch';
        if (dragging.current) follow(event);
      }}
      onPointerMove={(event) => {
        if (startX.current === null) return;
        dragging.current ||= Math.abs(event.clientX - startX.current) > TOUCH_SLOP;
        if (dragging.current) follow(event);
      }}
      onPointerUp={(event) => {
        // Un toque sin arrastrar también la lleva a ese lugar.
        if (startX.current !== null) follow(event);
        startX.current = null;
      }}
      onPointerCancel={() => {
        startX.current = null;
      }}
    >
      {/* El control para teclado y lectores de pantalla; con el puntero se arrastra sobre toda la imagen. */}
      <input className={styles.compareRange} type="range" min={0} max={100} value={Math.round(split * 100)} aria-label={copy.compareSlider} onChange={(event) => onMove(Number(event.target.value) / 100)} />
      <div className={styles.divider} style={{ '--split': split } as CSSProperties} aria-hidden="true">
        <span className={styles.dividerLine} data-part="compare-line" />
        <span className={styles.knob} data-part="compare-handle">
          <svg viewBox="0 0 24 24" width="100%" height="100%">
            <path d="M9 7 4 12l5 5M15 7l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2.5" />
          </svg>
        </span>
      </div>
      {tags && (
        <>
          <span className={styles.sideTag} data-part="compare-tag" data-side="left" data-hidden={split < TAG_ROOM || undefined} aria-hidden="true">{copy.correct}</span>
          <span className={styles.sideTag} data-part="compare-tag" data-side="right" data-hidden={split > 1 - TAG_ROOM || undefined} aria-hidden="true">{copy.yours}</span>
        </>
      )}
    </div>
  );
}
