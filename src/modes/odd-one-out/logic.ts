// Impostor: en cada ronda, cinco elementos comparten un grupo y uno no. Lógica pura.
//
// Una sola lectura. Antes de aceptar una ronda se la compara con TODOS los grupos del catálogo: si alguno dejara afuera a
// otro de los seis, esa ronda tendría dos respuestas defendibles y se descarta.

import { seedFor, type DailyContext } from '@/engine/daily';
import { mulberry32, pickN, shuffle, type Rng } from '@/engine/rng';
import { groupsFor, type Catalog, type PlayGroup } from '../group-catalog/catalog';
import type { OddDifficulty } from './types';

export const ROUNDS = 10;
/** Los que comparten el grupo; con el impostor son seis casillas. */
export const CREW = 5;
/** Fallos permitidos si la configuración del modo no dice otra cosa. */
export const DEFAULT_LIVES = 3;

const MAX_TRIES = 80;
/** Entre cuántos candidatos se busca al que más se parece a los demás. */
const DISGUISE_CANDIDATES = 24;
/** Cuántos grupos se nombran como mucho al revelar una ronda. */
const MAX_REASONS = 3;

export interface Round {
  /** Las seis casillas, mezcladas. */
  readonly tiles: readonly string[];
  readonly odd: string;
  /** Lo que comparten los otros cinco y el impostor no: primero el grupo de la ronda. */
  readonly reasons: readonly string[];
}

/** A quiénes podría dejar afuera `group` como único que no pertenece entre `tiles`. Un dudoso puede leerse de las dos maneras. */
function excludedBy(group: PlayGroup, tiles: readonly string[]): readonly string[] {
  const outside = tiles.filter((id) => !group.members.has(id));
  const sure = outside.filter((id) => !group.doubtful.has(id));
  return sure.length > 1 ? [] : sure.length === 1 ? sure : outside;
}

/** ¿La ronda tiene una sola respuesta, mirando todo el catálogo? */
export function isFair(tiles: readonly string[], odd: string, catalog: Catalog): boolean {
  return catalog.all.every((group) => excludedBy(group, tiles).every((id) => id === odd));
}

/** Cuántos grupos comparte un candidato con al menos tres de los cinco. */
function disguise(candidate: string, crew: readonly string[], catalog: Catalog): number {
  return catalog.usable.filter((group) => group.members.has(candidate) && crew.filter((id) => group.members.has(id)).length >= 3).length;
}

function drawRound(rng: Rng, group: PlayGroup, catalog: Catalog, { disguised }: OddDifficulty): Round | null {
  const outside = catalog.eligible.filter((id) => !group.members.has(id) && !group.doubtful.has(id));
  if (outside.length === 0) return null;
  const crew = pickN(rng, group.available, CREW);
  const candidates = pickN(rng, outside, Math.min(DISGUISE_CANDIDATES, outside.length));
  // Sin disfraz vale cualquiera; con disfraz, del más parecido al menos. Siempre, el primero que deja una sola respuesta.
  const ordered = disguised
    ? candidates.map((id, index) => ({ id, index, score: disguise(id, crew, catalog) })).sort((a, b) => b.score - a.score || a.index - b.index).map(({ id }) => id)
    : candidates;
  const odd = ordered.find((id) => isFair([...crew, id], id, catalog));
  if (odd === undefined) return null;
  const others = catalog.usable.filter((other) => other !== group && !other.members.has(odd) && !other.doubtful.has(odd) && crew.every((id) => other.members.has(id)));
  return { tiles: shuffle(rng, [...crew, odd]), odd, reasons: [group, ...others].slice(0, MAX_REASONS).map(({ name }) => name) };
}

/** Las rondas de un día, sin repetir grupo. `null` si con estos filtros no alcanzan. */
export function buildRounds(catalog: Catalog, ctx: DailyContext, difficulty: OddDifficulty): Round[] | null {
  const rng = mulberry32(seedFor(ctx));
  const pool = groupsFor(catalog, difficulty.levels, CREW);
  const rounds: Round[] = [];
  const used = new Set<PlayGroup>();
  let last = '';
  for (let tries = 0; rounds.length < ROUNDS && tries < MAX_TRIES * ROUNDS; tries++) {
    // Primero la categoría (distinta de la anterior si se puede) y después el grupo, para que no salgan siempre los tipos.
    const fresh = pool.filter((group) => !used.has(group));
    const source = fresh.length > 0 ? fresh : pool;
    if (source.length === 0) return null;
    const categories = [...new Set(source.map((group) => group.category))].sort();
    const choices = categories.length > 1 ? categories.filter((category) => category !== last) : categories;
    const category = pickN(rng, choices, 1)[0];
    const [group] = pickN(rng, source.filter((candidate) => candidate.category === category), 1);
    const round = drawRound(rng, group, catalog, difficulty);
    if (round === null) continue;
    rounds.push(round);
    used.add(group);
    last = category;
  }
  return rounds.length === ROUNDS ? rounds : null;
}

// --- La partida --------------------------------------------------------------------

export interface OddProgress {
  readonly hits: number;
  readonly mistakes: number;
  /** Las rondas jugadas, en orden: acertada o no. */
  readonly results: readonly boolean[];
  readonly won: boolean;
  readonly over: boolean;
}

export function progressOf(picks: readonly string[], rounds: readonly Round[], lives: number): OddProgress {
  const results: boolean[] = [];
  for (const [index, pick] of picks.entries()) {
    if (index >= rounds.length || results.filter((hit) => !hit).length >= lives) break;
    results.push(pick === rounds[index].odd);
  }
  const mistakes = results.filter((hit) => !hit).length;
  const lost = mistakes >= lives;
  const won = !lost && results.length === rounds.length;
  return { hits: results.length - mistakes, mistakes, results, won, over: won || lost };
}

export function restorePicks(stored: readonly unknown[] | undefined, rounds: readonly Round[], lives: number): string[] {
  const picks: string[] = [];
  for (const [index, pick] of (stored ?? []).entries()) {
    if (typeof pick !== 'string' || !rounds[index]?.tiles.includes(pick) || progressOf(picks, rounds, lives).over) break;
    picks.push(pick);
  }
  return picks;
}
