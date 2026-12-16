// Conexiones sobre un catálogo de grupos: N grupos de N elementos (4 × 4 o 5 × 5). Lógica pura.
//
// Solución única. En las dificultades sin cruces, un elemento entra solo si no pertenece (ni es dudoso) a otro grupo del
// tablero. Con cruces, algunos encajan en dos: es la gracia de las difíciles, pero antes de aceptar un tablero se cuentan
// todas las maneras de repartirlo (`countPartitions`) y solo sirve si hay una. Así nunca se pierde por una respuesta que
// también era correcta de punta a punta.

import { seedFor, type DailyContext } from '@/engine/daily';
import { mulberry32, pickN, randomInt, shuffle, type Rng } from '@/engine/rng';
import { groupsFor, levelSteps, pickGroups, sharedBy, type Catalog, type PlayGroup } from '../group-catalog/catalog';
import type { PuzzleSize } from './types';

/** Un grupo del tablero con los elementos que salieron. */
export interface BoardGroup {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  /** Su color, de 1 a 5: los grupos van del más fácil al más difícil. */
  readonly tone: number;
  readonly members: readonly string[];
  /** Si es un grupo de formas: la imagen de cada integrante al revelarlo. */
  readonly images?: Readonly<Record<string, string>>;
}

export interface Board {
  readonly size: PuzzleSize;
  readonly groups: readonly BoardGroup[];
  /** Los elementos como se ven al empezar: ninguna fila es un grupo entero. */
  readonly start: readonly string[];
}

export interface BoardRules {
  readonly size: PuzzleSize;
  readonly levels: readonly number[];
  readonly crossings: boolean;
}

const MAX_TRIES = 400;
/** Con cruces, los elementos que encajan en dos grupos que se buscan como mínimo. */
export const WANTED_TRAPS = 2;
/** Cuántos de esos puede aportar cada grupo. */
const MAX_TRAPS_PER_GROUP = 2;

/**
 * De cuántas maneras se pueden repartir los elementos en grupos de `size`. `options[i]` son los grupos (por índice) en
 * los que encaja el elemento `i`. Corta al llegar a `limit`: alcanza con saber si hay más de una.
 */
export function countPartitions(options: readonly (readonly number[])[], groups: number, size: number, limit = 2): number {
  const order = [...options].sort((a, b) => a.length - b.length);
  const room = Array.from({ length: groups }, () => size);
  let found = 0;
  const walk = (index: number): void => {
    if (found >= limit) return;
    if (index === order.length) {
      found++;
      return;
    }
    for (const group of order[index]) {
      if (room[group] === 0) continue;
      room[group]--;
      walk(index + 1);
      room[group]++;
    }
  };
  walk(0);
  return found;
}

/** Los elementos de cada grupo, sin repetir ninguno, o `null` si a alguno no le alcanzan. */
function drawMembers(rng: Rng, chosen: readonly PlayGroup[], size: number, crossings: boolean): string[][] | null {
  const used = new Set<string>();
  const result: string[][] = [];
  for (const group of chosen) {
    const others = chosen.filter((other) => other !== group);
    const clear = group.available.filter((id) => !used.has(id) && others.every((other) => !other.doubtful.has(id)));
    const exclusive = clear.filter((id) => others.every((other) => !other.members.has(id)));
    const crossed = crossings ? clear.filter((id) => others.some((other) => other.members.has(id))) : [];
    const traps = Math.min(crossed.length, crossings ? randomInt(rng, 0, MAX_TRAPS_PER_GROUP + 1) : 0);
    if (exclusive.length < size - traps) return null;
    const members = [...pickN(rng, crossed, traps), ...pickN(rng, exclusive, size - traps)].sort();
    members.forEach((id) => used.add(id));
    result.push(members);
  }
  return result;
}

/** ¿Alguna fila de la grilla ya es un grupo entero? */
export function hasSolvedRow(arrangement: readonly string[], groups: readonly BoardGroup[], size: number): boolean {
  for (let from = 0; from < arrangement.length; from += size) {
    const row = arrangement.slice(from, from + size);
    if (groups.some((group) => row.every((id) => group.members.includes(id)))) return true;
  }
  return false;
}

/**
 * El tablero de un día. Depende solo de `ctx` y del catálogo. Si con los niveles de la dificultad no se puede armar (pasa
 * con una sola generación activa), se suma el nivel anterior: ver `levelSteps`. `null` si con estos filtros no hay grupos.
 */
export function buildBoard(catalog: Catalog, ctx: DailyContext, rules: BoardRules): Board | null {
  const rng = mulberry32(seedFor(ctx));
  for (const levels of levelSteps(rules.levels)) {
    const board = drawBoard(rng, catalog, { ...rules, levels });
    if (board !== null) return board;
  }
  return null;
}

function drawBoard(rng: Rng, catalog: Catalog, { size, levels, crossings }: BoardRules): Board | null {
  const pool = groupsFor(catalog, levels, size);
  let best: { chosen: PlayGroup[]; members: string[][]; traps: number } | null = null;
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    const chosen = pickGroups(rng, pool, size);
    if (chosen === null) return null;
    const members = drawMembers(rng, chosen, size, crossings);
    if (members === null) continue;
    const options = members.flat().map((id) => chosen.flatMap((group, index) => (group.members.has(id) ? [index] : [])));
    const traps = options.filter((groups) => groups.length > 1).length;
    if (crossings && countPartitions(options, size, size) !== 1) continue;
    if (best === null || traps > best.traps) best = { chosen, members, traps };
    if (!crossings || traps >= WANTED_TRAPS) break;
  }
  if (best === null) return null;

  const { chosen, members } = best;
  const groups = chosen
    .map((group, index) => ({ group, members: members[index] }))
    .sort((a, b) => a.group.level - b.group.level || (a.group.id < b.group.id ? -1 : 1))
    .map(({ group, members: ids }, index): BoardGroup => ({ id: group.id, name: group.name, category: group.category, tone: index + 1, members: ids, ...(group.images ? { images: group.images } : {}) }));
  const ids = groups.flatMap((group) => group.members);
  let start = shuffle(rng, ids);
  for (let tries = 0; tries < 20 && hasSolvedRow(start, groups, size); tries++) start = shuffle(rng, ids);
  return { size, groups, start };
}

// --- La partida --------------------------------------------------------------------

/** Cuántos de los elegidos son del grupo que más se les parece. Con `size` de `size`, acertaron. */
export function closest(selection: readonly string[], candidates: readonly BoardGroup[]): { hits: number; group: BoardGroup | null } {
  let best: { hits: number; group: BoardGroup | null } = { hits: 0, group: null };
  for (const group of candidates) {
    const hits = selection.filter((id) => group.members.includes(id)).length;
    if (hits > best.hits) best = { hits, group };
  }
  return best;
}

export interface Progress {
  /** En el orden en que se resolvieron. */
  readonly solved: readonly BoardGroup[];
  readonly mistakes: number;
  readonly won: boolean;
  readonly over: boolean;
}

export function progressOf(attempts: readonly (readonly string[])[], board: Board, maxMistakes: number): Progress {
  const solved: BoardGroup[] = [];
  let mistakes = 0;
  for (const attempt of attempts) {
    if (mistakes >= maxMistakes || solved.length === board.groups.length) break;
    const { hits, group } = closest(attempt, board.groups.filter((candidate) => !solved.includes(candidate)));
    if (group !== null && hits === board.size) solved.push(group);
    else mistakes++;
  }
  const won = solved.length === board.groups.length;
  return { solved, mistakes, won, over: won || mistakes >= maxMistakes };
}

/** ¿Los elegidos comparten un grupo de verdad, aunque no sea uno de los de este tablero? Cuenta como error, pero se explica. */
export function sharesOutsideBoard(selection: readonly string[], board: Board, catalog: Catalog): boolean {
  return sharedBy(catalog, selection).some((group) => board.groups.every((candidate) => candidate.id !== group.id));
}

/** Los errores permitidos: los del modo en 4 × 4 y uno más en 5 × 5. */
export function mistakesFor(base: number, size: PuzzleSize): number {
  return base + (size - 4);
}

/**
 * Lo que marcan `used` pistas: por cada una, un elemento más de cada grupo que falta, en el orden del tablero. Devuelve el
 * color de cada elemento marcado.
 */
export function hintedTiles(board: Board, solved: readonly BoardGroup[], used: number): Map<string, number> {
  const marked = new Map<string, number>();
  for (const group of board.groups) {
    if (solved.includes(group)) continue;
    board.start.filter((id) => group.members.includes(id)).slice(0, used).forEach((id) => marked.set(id, group.tone));
  }
  return marked;
}

/** Las selecciones guardadas que siguen valiendo con el tablero de hoy, desde el principio hasta la primera que no. */
export function restoreAttempts(stored: readonly unknown[] | undefined, board: Board, maxMistakes: number): string[][] {
  const ids = new Set(board.start);
  const restored: string[][] = [];
  for (const attempt of stored ?? []) {
    if (!Array.isArray(attempt) || attempt.length !== board.size) break;
    if (!attempt.every((id): id is string => typeof id === 'string' && ids.has(id)) || new Set(attempt).size !== board.size) break;
    const progress = progressOf(restored, board, maxMistakes);
    if (progress.over || progress.solved.some((group) => attempt.some((id) => group.members.includes(id)))) break;
    restored.push([...attempt]);
  }
  return restored;
}

const SQUARES = ['🟨', '🟩', '🟦', '🟪', '🟧'] as const;

/** Una línea por envío, con un cuadrado por elemento del color de su grupo. No dice qué grupos ni qué elementos eran. */
export function shareGrid(attempts: readonly (readonly string[])[], board: Board): string[] {
  return attempts.map((attempt) =>
    attempt
      .map((id) => board.groups.find((group) => group.members.includes(id))?.tone ?? 0)
      .sort((a, b) => a - b)
      .map((tone) => SQUARES[tone - 1] ?? '⬜')
      .join(''),
  );
}
