// Configuración y datos del motor `color-guess` (SPEC "Modo Color"). El motor solo recibe esto y no conoce ninguna
// franquicia: las partes salen de data/<franquicia>/color.json y las metas, de la config del modo.

/** Una parte de un personaje para adivinar su color (la genera scripts/data/color.ts). */
export interface ColorPart {
  /** Estable: `<entidad>-<parte>`. */
  readonly id: string;
  /** Id de la entidad dueña: sus series y sus marcas (relleno, manga) deciden si la parte puede salir. */
  readonly entity: string;
  /** Texto de la parte, con artículo ("el cuerpo", "las alas"). */
  readonly part: string;
  /** Color correcto, `#rrggbb`. */
  readonly answer: string;
  /** Ruta pública de la máscara (PNG de 512 px). */
  readonly mask: string;
  /** Imagen propia del modo, cuando reemplaza a la de la entidad (la máscara se armó sobre ella). */
  readonly image?: string;
  /** Fracción de la figura que cubre la parte. */
  readonly area: number;
}

export interface ColorGuessConfig {
  /** Meta de cada dificultad (fácil, normal y difícil): gana el promedio que la supera. */
  readonly goals: readonly [number, number, number];
  /** `D` de la SPEC: la distancia en OKLab que ya da 0 puntos. */
  readonly scale: number;
}

/** Un color elegido con los tres controles: tono de 0 a 359 grados, saturación y brillo de 0 a 100. */
export interface Hsv {
  readonly h: number;
  readonly s: number;
  readonly v: number;
}

/** Una ronda confirmada. */
export interface RoundRecord {
  /** Id de la parte que se jugó (para comprobar al recargar que sigue siendo la misma ronda). */
  readonly part: string;
  readonly pick: Hsv;
  /** Si se usó la ayuda en esta ronda. */
  readonly hint: boolean;
  /** Puntaje de 0 a 10, con dos decimales. */
  readonly score: number;
}

/** Lo que se guarda de la ronda en curso. */
export interface ColorDraft {
  /** Cuántas rondas ya se dejaron atrás con Siguiente; la ronda que se ve es esta. */
  readonly advanced: number;
  /** Dónde están los controles de la ronda que todavía no se confirmó. */
  readonly pick: Hsv;
  /** Si se pidió la ayuda en la ronda que todavía no se confirmó. */
  readonly hint: boolean;
}

export interface ColorState {
  readonly rounds: readonly RoundRecord[];
  readonly draft: ColorDraft;
}
