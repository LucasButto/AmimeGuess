'use client';

import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { es } from '@/i18n/es';
import { HueControl, type ColorControlsProps } from './ColorControls';
import { hsvToRgb, rgbToHex } from './color';
import { keyToPick, pointToPick } from './picker';
import styles from './ColorGuessGame.module.scss';

const copy = es.colorGuess;

/**
 * El selector tipo paleta: un cuadro con la saturación a lo ancho y el brillo a lo alto, y debajo una muestra del color
 * con su código y la barra del tono. Elige lo mismo que las tres barras.
 */
export function ColorPalette({ pick, onChange, onCommit, hint, disabled = false }: ColorControlsProps) {
  const dragging = useRef(false);
  const hex = rgbToHex(hsvToRgb(pick));

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) onChange({ ...pick, ...pointToPick((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height) });
  };
  const release = () => {
    if (!dragging.current) return;
    dragging.current = false;
    onCommit?.();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const next = keyToPick(pick, event.key, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    onChange({ ...pick, ...next });
  };
  // Los valores de los dos ejes para teclado y lectores de pantalla; con el puntero se arrastra sobre todo el cuadro.
  const axis = { className: styles.paletteRange, min: 0, max: 100, step: 1, disabled, onKeyDown, onKeyUp: onCommit } as const;

  return (
    <div className={`${styles.controls} ${styles.palette}`} role="group" aria-label={copy.controls} data-part="controls" data-hint={hint ? '' : undefined}>
      {/* El tono, la posición y la muestra son valores de ejecución (variables CSS en línea). */}
      <div
        className={styles.paletteArea}
        style={{ '--hue': rgbToHex(hsvToRgb({ h: pick.h, s: 100, v: 100 })), '--x': pick.s / 100, '--y': 1 - pick.v / 100, '--swatch': hex } as CSSProperties}
        data-part="palette-area"
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragging.current = true;
          follow(event);
        }}
        onPointerMove={(event) => {
          if (dragging.current) follow(event);
        }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <input type="range" {...axis} value={pick.s} aria-label={copy.saturation} aria-valuetext={copy.percentValue(pick.s)} onChange={(event) => onChange({ ...pick, s: Number(event.currentTarget.value) })} />
        <input type="range" {...axis} value={pick.v} aria-label={copy.brightness} aria-valuetext={copy.percentValue(pick.v)} onChange={(event) => onChange({ ...pick, v: Number(event.currentTarget.value) })} />
        <span className={styles.paletteThumb} data-part="palette-thumb" aria-hidden="true" />
      </div>
      <div className={styles.paletteRow}>
        <div className={styles.paletteSample} style={{ '--swatch': hex } as CSSProperties}>
          <span className={styles.paletteSwatch} data-part="palette-swatch" aria-hidden="true" />
          <span className={styles.paletteHex}>{hex.toUpperCase()}</span>
        </div>
        <HueControl pick={pick} onChange={onChange} onCommit={onCommit} hint={hint} disabled={disabled} />
      </div>
    </div>
  );
}
