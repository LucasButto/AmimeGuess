// Lógica pura del motor `color-guess` (SPEC "Modo Color"). Sin React y sin nada de ninguna franquicia. Las 3 rondas
// de cada dificultad salen del pool ordenado por id y de una mezcla con la semilla del reto (SPEC 5, "Modos de
// secuencia"): nunca de azar ni de un reloj, así dos personas con los mismos filtros y la misma dificultad juegan las
// mismas partes. La dificultad viaja en la `filterKey` de la sesión (`~d1`, `~d2`, `~d3`).

import { seedFor, type DailyContext } from '@/engine/daily';
import { eligibleEntities } from '@/engine/filters';
import { mulberry32, shuffle } from '@/engine/rng';
import type { Entity } from '@/engine/types';
import { hexToRgb, hsvToRgb, hueOf, oklabDistance } from './color';
import type { ColorDraft, ColorPart, ColorState, Hsv, RoundRecord } from './types';

/** Rondas de cada reto: siempre 3, con un envío cada una. */
export const ROUNDS = 3;
/** Dónde arrancan los tres controles en cada ronda: tono 180°, saturación 50 % y brillo 50 %. */
export const START: Hsv = { h: 180, s: 50, v: 50 };
/** Ancho del rango de tono que muestra la ayuda, en grados. */
export const HINT_WIDTH = 60;
/** Lo que resta la ayuda al puntaje de la ronda. */
export const HINT_PENALTY = 1;
/** Las dificultades, en el orden de `ColorGuessConfig.goals`; la normal es la de siempre. */
export const LEVELS = 3;
export const DEFAULT_LEVEL = 1;

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Redondeo a centésimos, para que el puntaje que se ve sea el que cuenta. */
export const round2 = (value: number): number => Math.round(value * 100) / 100;

// --- Pool y sorteo ------------------------------------------------------------

/**
 * Las partes que pueden salir con las series activas: las de entidades elegibles (regla 1 de la SPEC). Las marcas de
 * relleno y manga llegan ya aplicadas en `entities`, así que una parte respeta los filtros a través de su entidad.
 * Ordenadas por id: de ese orden depende el sorteo, así que no puede depender del de los datos.
 */
export function poolOf(parts: readonly ColorPart[], entities: readonly Pick<Entity, 'id' | 'series'>[], active: readonly string[]): ColorPart[] {
  const available = new Set(eligibleEntities(entities, active).map((entity) => entity.id));
  return parts.filter((part) => available.has(part.entity)).sort(byId);
}

/** Cuántos personajes distintos pueden salir: con menos de `ROUNDS` no se arma el reto. */
export function poolSizeOf(pool: readonly ColorPart[]): number {
  return new Set(pool.map((part) => part.entity)).size;
}

/** Una ronda sorteada: la parte y dónde cae el color correcto dentro del rango de la ayuda (0 a 1). */
export interface DrawnRound {
  readonly part: ColorPart;
  readonly hintOffset: number;
}

/** La imagen sobre la que se pinta: la máscara se armó sobre la imagen propia del modo cuando la parte tiene una (Torkoal sin humo). */
export const imageOf = (part: ColorPart, entity: Entity | undefined): string => part.image ?? (entity?.image ? `/img/${entity.image}-512.webp` : '');

/**
 * Las rondas del reto, con la semilla de `(franchise, mode, filterKey, day)`: primero una mezcla de los personajes
 * (ordenados por id) de la que salen los `ROUNDS` primeros, todos con la misma chance aunque tengan varias partes; y
 * después, para cada uno, una de sus partes (ordenadas por id) y la posición de su ayuda. Con menos de `ROUNDS`
 * personajes devuelve los que haya.
 */
export function drawRounds(pool: readonly ColorPart[], ctx: DailyContext): DrawnRound[] {
  const rng = mulberry32(seedFor(ctx));
  const partsOf = new Map<string, ColorPart[]>();
  for (const part of [...pool].sort(byId)) partsOf.set(part.entity, [...(partsOf.get(part.entity) ?? []), part]);
  const characters = [...partsOf.keys()].sort();
  return shuffle(rng, characters)
    .slice(0, ROUNDS)
    .map((entity) => {
      const options = partsOf.get(entity)!;
      const part = options[Math.floor(rng() * options.length)];
      return { part, hintOffset: rng() };
    });
}

// --- Puntaje ------------------------------------------------------------------

/**
 * Puntaje de una ronda, de 0 a 10 con dos decimales: `10 × max(0, 1 − d / D)` con la distancia en OKLab entre el color
 * elegido y el correcto. La ayuda resta `HINT_PENALTY` sin bajar de 0.
 */
export function scoreOf(pick: Hsv, answer: string, scale: number, hint: boolean): number {
  const distance = oklabDistance(hsvToRgb(pick), hexToRgb(answer));
  const raw = 10 * Math.max(0, 1 - distance / scale);
  return round2(Math.max(0, raw - (hint ? HINT_PENALTY : 0)));
}

/** El resultado del reto: el promedio de las rondas, con las que faltan en 0 (si se rindió antes). */
export function averageOf(scores: readonly number[]): number {
  const total = scores.slice(0, ROUNDS).reduce((sum, score) => sum + score, 0);
  return round2(total / ROUNDS);
}

/** ¿El promedio supera la meta? Se compara en centésimos: 8,00 no supera 8 y 8,01 sí. */
export function beatsGoal(average: number, goal: number): boolean {
  return Math.round(average * 100) > Math.round(goal * 100);
}

/** Cómo se comparte una ronda: acierto desde 8, parcial desde 5, error por debajo. */
export function shareMarkOf(score: number): 'correct' | 'partial' | 'incorrect' {
  return score >= 8 ? 'correct' : score >= 5 ? 'partial' : 'incorrect';
}

/** El rango de tono de la ayuda: empieza en `start` (0 a 360) y mide `HINT_WIDTH` grados; contiene el tono correcto. */
export function hintRange(answer: string, offset: number): { readonly start: number; readonly width: number } {
  const hue = hueOf(hexToRgb(answer));
  return { start: (hue - offset * HINT_WIDTH + 360) % 360, width: HINT_WIDTH };
}

// --- Estado guardado ----------------------------------------------------------

export function emptyDraft(advanced = 0): ColorDraft {
  return { advanced, pick: START, hint: false };
}

const isNumberIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

function readHsv(value: unknown): Hsv | null {
  if (typeof value !== 'object' || value === null) return null;
  const { h, s, v } = value as Record<string, unknown>;
  return isNumberIn(h, 0, 360) && isNumberIn(s, 0, 100) && isNumberIn(v, 0, 100) ? { h, s, v } : null;
}

/**
 * El estado de la partida a partir de lo guardado. Las rondas confirmadas tienen que ser las del sorteo de hoy, en
 * orden (si el dataset cambió y ya no coinciden, se descartan desde la primera distinta). El puntaje se vuelve a
 * calcular con la escala de ahora, así lo guardado no puede traer un puntaje inventado.
 */
export function restoreState(saved: { attempts?: unknown; draft?: unknown } | null, rounds: readonly DrawnRound[], scale: number): ColorState {
  const records: RoundRecord[] = [];
  const attempts = Array.isArray(saved?.attempts) ? saved.attempts : [];
  for (const [index, value] of attempts.entries()) {
    const round = rounds[index];
    if (!round || typeof value !== 'object' || value === null) break;
    const { part, pick, hint } = value as Record<string, unknown>;
    const hsv = readHsv(pick);
    if (part !== round.part.id || hsv === null || typeof hint !== 'boolean') break;
    records.push({ part: round.part.id, pick: hsv, hint, score: scoreOf(hsv, round.part.answer, scale, hint) });
  }
  const draft = typeof saved?.draft === 'object' && saved.draft !== null ? (saved.draft as Record<string, unknown>) : {};
  // Se ve la ronda que sigue a las que se dejaron atrás; no puede adelantarse a las confirmadas.
  const advanced = isNumberIn(draft.advanced, 0, ROUNDS) && Number.isInteger(draft.advanced) ? Math.min(draft.advanced, records.length) : Math.max(0, records.length - 1);
  const pending = records.length === advanced;
  return {
    rounds: records,
    draft: {
      advanced,
      pick: pending ? (readHsv(draft.pick) ?? START) : START,
      hint: pending && draft.hint === true,
    },
  };
}

/** Confirma el color de la ronda en curso. */
export function confirmRound(state: ColorState, round: DrawnRound, scale: number): ColorState {
  if (state.rounds.length !== state.draft.advanced) return state;
  const { pick, hint } = state.draft;
  const record: RoundRecord = { part: round.part.id, pick, hint, score: scoreOf(pick, round.part.answer, scale, hint) };
  return { rounds: [...state.rounds, record], draft: { ...state.draft } };
}

/** Pasa de la ronda ya confirmada a la siguiente (o, después de la última, al resultado). */
export function advance(state: ColorState): ColorState {
  if (state.rounds.length <= state.draft.advanced) return state;
  return { rounds: state.rounds, draft: emptyDraft(state.draft.advanced + 1) };
}

/** ¿Ya se vieron las 3 rondas y se pidió el resultado? */
export const isFinished = (state: ColorState): boolean => state.draft.advanced >= ROUNDS;
