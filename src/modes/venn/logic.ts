// Venn: tres grupos a la vista, como círculos que se cruzan, y ocho elementos: uno para cada zona (las siete de los
// círculos y "ninguno"). Lógica pura. Cada zona es un número de 0 a 7: un bit por círculo.

import { seedFor, type DailyContext } from '@/engine/daily';
import { mulberry32, pickN, shuffle, type Rng } from '@/engine/rng';
import { groupsFor, levelSteps, pickGroups, MIN_AVAILABLE, type Catalog, type PlayGroup } from '../group-catalog/catalog';

export const CIRCLES = 3;
export const REGIONS = 2 ** CIRCLES;
/** Comprobaciones por reto si la configuración del modo no dice otra cosa. */
export const DEFAULT_CHECKS = 3;

const MAX_TRIES = 1500;

export interface VennPuzzle {
  readonly circles: readonly { readonly id: string; readonly name: string; readonly category: string }[];
  readonly tiles: readonly string[];
  /** La zona de cada elemento. */
  readonly solution: Readonly<Record<string, number>>;
}

/** Los círculos (por índice) que forman una zona. */
export function circlesOf(region: number): number[] {
  return Array.from({ length: CIRCLES }, (_, index) => index).filter((index) => (region & (1 << index)) !== 0);
}

/** Un reto con grupos de `pool`, o `null` si no apareció ninguno cuyas ocho zonas tengan a alguien. */
function drawVenn(rng: Rng, catalog: Catalog, pool: readonly PlayGroup[]): VennPuzzle | null {
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    const chosen = pickGroups(rng, pool, CIRCLES, 1) ?? pickGroups(rng, pool, CIRCLES);
    if (chosen === null) return null;
    const [first, ...rest] = chosen;
    // Casi todos los tríos fallan por el centro: se mira primero, que es lo más barato.
    if (!first.available.some((id) => rest.every((group) => group.members.has(id)))) continue;
    const zones: string[][] = Array.from({ length: REGIONS }, () => []);
    for (const id of catalog.eligible) {
      // Un dudoso en cualquiera de los tres no tiene una zona clara.
      if (chosen.some((group) => group.doubtful.has(id))) continue;
      zones[chosen.reduce((region, group, index) => (group.members.has(id) ? region | (1 << index) : region), 0)].push(id);
    }
    if (zones.some((zone) => zone.length === 0)) continue;
    const picked = zones.map((zone) => pickN(rng, zone, 1)[0]);
    return {
      circles: chosen.map(({ id, name, category }) => ({ id, name, category })),
      tiles: shuffle(rng, picked),
      solution: Object.fromEntries(picked.map((id, region) => [id, region])),
    };
  }
  return null;
}

/**
 * El reto de un día. Con pocas series activas puede no haber tres grupos difíciles que se crucen en todas las zonas: en ese
 * caso se suman los del nivel anterior, hasta llegar al más fácil (`levelSteps`) y, por último, se prueba solo con el nivel 1,
 * que tiene los grupos más grandes. `null` si ni así se puede.
 */
export function buildVenn(catalog: Catalog, ctx: DailyContext, levels: readonly number[]): VennPuzzle | null {
  const rng = mulberry32(seedFor(ctx));
  const steps = levelSteps(levels);
  const last = steps[steps.length - 1];
  if (last.length > 1) steps.push([1]);
  for (const allowed of steps) {
    const puzzle = drawVenn(rng, catalog, groupsFor(catalog, allowed, MIN_AVAILABLE));
    if (puzzle !== null) return puzzle;
  }
  return null;
}

// --- La partida --------------------------------------------------------------------

/** Dónde está cada elemento; los que faltan ubicar no aparecen. */
export type Placement = Readonly<Record<string, number>>;

/** Pone un elemento en una zona. Si estaba ocupada, el que estaba pasa al lugar que dejó el nuevo (o vuelve a la bandeja). */
export function place(placement: Placement, id: string, region: number): Placement {
  const next: Record<string, number> = { ...placement };
  const previous = next[id];
  const occupant = Object.keys(next).find((other) => other !== id && next[other] === region);
  if (occupant !== undefined) {
    if (previous === undefined) delete next[occupant];
    else next[occupant] = previous;
  }
  next[id] = region;
  return next;
}

export function remove(placement: Placement, id: string): Placement {
  return Object.fromEntries(Object.entries(placement).filter(([other]) => other !== id));
}

/** Los elementos bien ubicados en una comprobación: quedan fijos. */
export function correctIn(placement: Placement, puzzle: VennPuzzle): string[] {
  return puzzle.tiles.filter((id) => placement[id] === puzzle.solution[id]);
}

export interface VennProgress {
  /** Los que ya se sabe que están bien. */
  readonly fixed: readonly string[];
  readonly won: boolean;
  readonly over: boolean;
}

export function progressOf(checks: readonly Placement[], puzzle: VennPuzzle, maxChecks: number): VennProgress {
  const fixed = puzzle.tiles.filter((id) => checks.some((check) => check[id] === puzzle.solution[id]));
  const won = fixed.length === puzzle.tiles.length;
  return { fixed, won, over: won || checks.length >= maxChecks };
}

const isPlacement = (value: unknown, puzzle: VennPuzzle): value is Placement =>
  typeof value === 'object' && value !== null && !Array.isArray(value) &&
  Object.entries(value).every(([id, region]) => puzzle.tiles.includes(id) && Number.isInteger(region) && region >= 0 && region < REGIONS) &&
  new Set(Object.values(value)).size === Object.keys(value).length;

export function restoreChecks(stored: readonly unknown[] | undefined, puzzle: VennPuzzle, maxChecks: number): Placement[] {
  const checks: Placement[] = [];
  for (const check of stored ?? []) {
    if (!isPlacement(check, puzzle) || Object.keys(check).length !== puzzle.tiles.length || progressOf(checks, puzzle, maxChecks).over) break;
    checks.push(check);
  }
  return checks;
}

/** Lo que se estaba armando: lo guardado si sigue siendo válido y, siempre, los fijos en su lugar. */
export function restorePlacement(draft: unknown, fixed: readonly string[], puzzle: VennPuzzle): Placement {
  const base = isPlacement(draft, puzzle) ? draft : {};
  return fixed.reduce<Placement>((placement, id) => (placement[id] === puzzle.solution[id] ? placement : place(placement, id, puzzle.solution[id])), base);
}

// --- El orden de la bandeja ---------------------------------------------------------

/**
 * Lo guardado a medias: la disposición y el orden en que se acomodó la bandeja. El orden lista los ocho (los ubicados
 * conservan su lugar para cuando vuelven). Antes se guardaba solo la disposición, y eso también se lee.
 */
export function readDraft(draft: unknown, puzzle: VennPuzzle): { readonly placement: unknown; readonly order: readonly string[] } {
  const wrapped = typeof draft === 'object' && draft !== null && 'placement' in draft ? (draft as { placement: unknown; order?: unknown }) : null;
  const order = wrapped?.order;
  const complete = Array.isArray(order) && order.length === puzzle.tiles.length && puzzle.tiles.every((id) => order.includes(id));
  return { placement: wrapped ? wrapped.placement : draft, order: complete ? (order as string[]) : puzzle.tiles };
}

/** Cambia de lugar a dos. */
export function swapTiles(order: readonly string[], first: string, second: string): string[] {
  return order.map((id) => (id === first ? second : id === second ? first : id));
}

/** Pone `id` justo antes de `before`, o al final si no se dice antes de quién. */
export function moveTile(order: readonly string[], id: string, before?: string): string[] {
  const rest = order.filter((other) => other !== id);
  const at = before === undefined ? -1 : rest.indexOf(before);
  rest.splice(at < 0 ? rest.length : at, 0, id);
  return rest;
}

/** El orden en el que, entre los que se ven en la bandeja (`visible`), `id` queda en el lugar `slot` y el resto se corre. */
export function moveToSlot(order: readonly string[], visible: readonly string[], id: string, slot: number): string[] {
  return moveTile(order, id, visible.filter((other) => other !== id)[slot]);
}

/** Una línea por comprobación: un cuadrado por zona, verde si estaba bien. */
export function checkMarks(checks: readonly Placement[], puzzle: VennPuzzle, marks: { correct: string; incorrect: string }): string[] {
  return checks.map((check) => puzzle.tiles.map((id) => (check[id] === puzzle.solution[id] ? marks.correct : marks.incorrect)).join(''));
}
