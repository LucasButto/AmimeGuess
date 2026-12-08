// Las dos piezas que comparten la revelación de una ronda y el resultado final: la muestra de un color y el medidor del puntaje.

import type { CSSProperties } from 'react';
import { es } from '@/i18n/es';
import styles from './ColorGuessGame.module.scss';
import { shareMarkOf } from './logic';

/** La muestra de un color con su nombre debajo. Sin `color`, el hueco vacío de lo que no se jugó. */
export function Swatch({ color, label }: { color?: string; label: string }) {
  return (
    <figure className={styles.swatch}>
      <span className={styles.swatchColor} data-part="swatch" data-empty={color === undefined || undefined} style={color === undefined ? undefined : ({ '--swatch': color } as CSSProperties)} />
      <figcaption>{label}</figcaption>
    </figure>
  );
}

/**
 * El puntaje como medidor que se llena (la piel lo dibuja a su manera); la fracción es un valor de ejecución. Con `live`
 * lo mueve quien lo usa (la cuenta del resultado) en vez de llenarse solo; `goal` marca la meta sobre la barra.
 */
export function ScoreMeter({ score, live = false, goal }: { score: number; live?: boolean; goal?: number }) {
  return (
    <span className={styles.meter} data-part="score-meter" data-mark={shareMarkOf(score)} data-live={live || undefined} style={{ '--score': score / 10 } as CSSProperties} aria-hidden="true">
      <span data-part="score-meter-label">{es.colorGuess.meterLabel}</span>
      <span className={styles.meterTrack} data-part="score-meter-track">
        <span className={styles.meterFill} data-part="score-meter-fill" />
        {goal !== undefined && <span className={styles.goalMark} data-part="goal-mark" style={{ '--goal': goal / 10 } as CSSProperties} />}
      </span>
    </span>
  );
}
