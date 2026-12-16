'use client';

import { useId, type CSSProperties } from 'react';
import { es } from '@/i18n/es';
import { hsvToRgb, rgbToHex } from './color';
import type { Hsv } from './types';
import styles from './ColorGuessGame.module.scss';

const copy = es.colorGuess;

/** El degradado del tono: el círculo de colores a saturación y brillo plenos, cada 30°. */
const HUE_TRACK = `linear-gradient(to right, ${Array.from({ length: 13 }, (_, index) => rgbToHex(hsvToRgb({ h: (index * 30) % 360, s: 100, v: 100 }))).join(', ')})`;

/** Un tramo de la franja de la ayuda, en fracciones del recorrido del control (0 a 1). */
interface Band {
  readonly start: number;
  readonly size: number;
}

/** La franja de la ayuda en el control de tono; si cruza 0°, en dos tramos. */
function bandsOf(hint: { readonly start: number; readonly width: number } | null): Band[] {
  if (!hint) return [];
  const end = hint.start + hint.width;
  if (end <= 360) return [{ start: hint.start / 359, size: hint.width / 359 }];
  return [
    { start: hint.start / 359, size: (360 - hint.start) / 359 },
    { start: 0, size: (end - 360) / 359 },
  ];
}

interface ControlProps {
  id: 'hue' | 'saturation' | 'brightness';
  label: string;
  value: number;
  max: number;
  valueText: string;
  track: string;
  bands?: readonly Band[];
  disabled: boolean;
  onChange: (value: number) => void;
  onCommit?: () => void;
}

function Control({ id, label, value, max, valueText, track, bands = [], disabled, onChange, onCommit }: ControlProps) {
  const inputId = useId();
  return (
    <div className={styles.control} data-control={id}>
      <label className={styles.controlLabel} htmlFor={inputId}>
        <span>{label}</span>
        <span className={styles.controlValue}>{valueText}</span>
      </label>
      {/* El degradado depende del color elegido: es un valor de ejecución (variable CSS en línea). */}
      <div className={styles.track} style={{ '--track': track } as CSSProperties} data-part="track">
        {bands.map((band) => (
          <span key={band.start} className={styles.band} style={{ '--band-start': band.start, '--band-size': band.size } as CSSProperties} aria-hidden="true" />
        ))}
        <input
          id={inputId}
          className={styles.range}
          type="range"
          min={0}
          max={max}
          step={1}
          value={value}
          disabled={disabled}
          aria-valuetext={valueText}
          onChange={(event) => onChange(Number(event.currentTarget.value))}
          onPointerUp={onCommit}
          onKeyUp={onCommit}
          data-part="handle"
        />
      </div>
    </div>
  );
}

export interface ColorControlsProps {
  pick: Hsv;
  onChange: (pick: Hsv) => void;
  /** Al soltar un control: guardar ya lo elegido (mientras se arrastra se guarda con una pausa). */
  onCommit?: () => void;
  /** La franja de la ayuda en el tono, si se pidió. */
  hint: { readonly start: number; readonly width: number } | null;
  disabled?: boolean;
}

/** La barra del tono, con la franja de la ayuda: la usan las tres barras y la paleta. */
export function HueControl({ pick, onChange, onCommit, hint, disabled = false }: ColorControlsProps) {
  return <Control id="hue" label={copy.hue} value={pick.h} max={359} valueText={copy.hueValue(pick.h)} track={HUE_TRACK} bands={bandsOf(hint)} disabled={disabled} onChange={(value) => onChange({ ...pick, h: value })} onCommit={onCommit} />;
}

/** Los tres controles del color, cada uno con el degradado de su eje como en el prototipo: tono, saturación y brillo. */
export function ColorControls({ pick, onChange, onCommit, hint, disabled = false }: ColorControlsProps) {
  const { h, s, v } = pick;
  const saturationTrack = `linear-gradient(to right, ${rgbToHex(hsvToRgb({ h, s: 0, v }))}, ${rgbToHex(hsvToRgb({ h, s: 100, v }))})`;
  const brightnessTrack = `linear-gradient(to right, #000000, ${rgbToHex(hsvToRgb({ h, s, v: 100 }))})`;
  return (
    <div className={styles.controls} role="group" aria-label={copy.controls} data-part="controls" data-hint={hint ? '' : undefined}>
      <HueControl pick={pick} onChange={onChange} onCommit={onCommit} hint={hint} disabled={disabled} />
      <Control id="saturation" label={copy.saturation} value={s} max={100} valueText={copy.percentValue(s)} track={saturationTrack} disabled={disabled} onChange={(value) => onChange({ ...pick, s: value })} onCommit={onCommit} />
      <Control id="brightness" label={copy.brightness} value={v} max={100} valueText={copy.percentValue(v)} track={brightnessTrack} disabled={disabled} onChange={(value) => onChange({ ...pick, v: value })} onCommit={onCommit} />
    </div>
  );
}
