// Lógica común de los modos de agrupar, sin React y sin nada de ninguna franquicia. El catálogo de una combinación de
// series se arma una vez y de él salen los retos del día con el PRNG sembrado por `seedFor`: nunca de azar ni de un reloj.

import { eligibleEntities } from '@/engine/filters';
import { randomInt, type Rng } from '@/engine/rng';
import type { Entity } from '@/engine/types';
import type { CatalogGroup } from './types';

/** Un grupo con menos elegibles que estos no sirve para ningún juego. */
export const MIN_AVAILABLE = 4;
/** Cuántos grupos utilizables hacen falta para ofrecer un modo con una combinación de series (regla 6 de la SPEC). */
export const MIN_GROUPS = 12;
/** Un grupo que junta a más de esta parte de los elegibles no dice nada (con una sola generación activa, "1.ª generación" son todos). */
export const MAX_SHARE = 0.5;
/** Cuántos grupos de una misma categoría admite un reto. */
export const MAX_PER_CATEGORY = 2;
/** Dos grupos que comparten más que esta parte del más chico son casi el mismo: no van juntos. */
export const MAX_OVERLAP = 0.5;

/** Un grupo con las series activas. */
export interface PlayGroup {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly level: number;
  readonly members: ReadonlySet<string>;
  readonly doubtful: ReadonlySet<string>;
  /** La imagen de cada integrante al revelar el grupo, si es de formas (ver `CatalogGroup.images`). */
  readonly images?: Readonly<Record<string, string>>;
  /** Los miembros elegibles, ordenados por id. */
  readonly available: readonly string[];
}

export interface Catalog {
  /** Los ids elegibles con las series activas, ordenados. */
  readonly eligible: readonly string[];
  /** Todos los grupos, ordenados por id: con ellos se comprueba que un reto no tenga otra lectura. */
  readonly all: readonly PlayGroup[];
  /** Los que pueden ser respuesta: ni muy chicos ni tan grandes que no digan nada. */
  readonly usable: readonly PlayGroup[];
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function catalogOf(groups: readonly CatalogGroup[], entities: readonly Entity[], active: readonly string[]): Catalog {
  const eligible = eligibleEntities(entities, active).map((entity) => entity.id).sort(compare);
  const known = new Set(eligible);
  const all = groups
    .map((group): PlayGroup => ({
      id: group.id,
      name: group.name,
      category: group.category,
      level: group.level,
      members: new Set(group.members),
      doubtful: new Set(group.doubtful ?? []),
      ...(group.images ? { images: group.images } : {}),
      available: [...new Set(group.members)].filter((id) => known.has(id)).sort(compare),
    }))
    .sort((a, b) => compare(a.id, b.id));
  const usable = all.filter((group) => group.available.length >= MIN_AVAILABLE && group.available.length <= eligible.length * MAX_SHARE);
  return { eligible, all, usable };
}

/** `catalogOf` con memoria: la misma combinación de series devuelve siempre el mismo catálogo. */
export function cachedCatalogs(groups: readonly CatalogGroup[], entities: readonly Entity[]): (active: readonly string[]) => Catalog {
  const built = new Map<string, Catalog>();
  return (active) => {
    const key = active.join('.');
    const found = built.get(key) ?? catalogOf(groups, entities, active);
    built.set(key, found);
    return found;
  };
}

/** Los grupos que pueden ser respuesta en una dificultad, con al menos `size` elegibles. */
export function groupsFor(catalog: Catalog, levels: readonly number[], size: number): PlayGroup[] {
  return catalog.usable.filter((group) => levels.includes(group.level) && group.available.length >= size);
}

/**
 * Los niveles con que se intenta armar un reto, del pedido al más amplio: primero los de la dificultad y, si con las series
 * activas no alcanzan (con una sola generación hay pocos grupos), se suma el nivel anterior, y otro más, hasta llegar al 1.
 * Solo se pasa al siguiente cuando el anterior no armó nada: los días que ya salían bien no cambian.
 */
export function levelSteps(levels: readonly number[]): number[][] {
  const allowed = [...levels];
  const steps = [[...allowed]];
  for (let floor = Math.min(...levels) - 1; floor >= 1; floor--) {
    allowed.push(floor);
    steps.push([...allowed]);
  }
  return steps;
}

/** ¿Son casi el mismo grupo? ("Evolucionan con una piedra" y "con Piedra Fuego", por ejemplo.) */
export function tooSimilar(a: PlayGroup, b: PlayGroup): boolean {
  const [small, big] = a.available.length <= b.available.length ? [a, b] : [b, a];
  const shared = small.available.filter((id) => big.members.has(id)).length;
  return shared > small.available.length * MAX_OVERLAP;
}

/**
 * `count` grupos distintos de `pool`. Primero se sortea la categoría y después el grupo: si no, los 18 tipos taparían a
 * las demás. Ninguno es casi igual a otro. `null` si no se pudo.
 */
export function pickGroups(rng: Rng, pool: readonly PlayGroup[], count: number, maxPerCategory = MAX_PER_CATEGORY): PlayGroup[] | null {
  const chosen: PlayGroup[] = [];
  let options = [...pool];
  while (chosen.length < count) {
    const categories = [...new Set(options.map((group) => group.category))].sort(compare);
    if (categories.length === 0) return null;
    const category = categories[randomInt(rng, 0, categories.length)];
    const candidates = options.filter((group) => group.category === category);
    const next = candidates[randomInt(rng, 0, candidates.length)];
    chosen.push(next);
    const full = chosen.filter((group) => group.category === category).length >= maxPerCategory;
    options = options.filter((group) => group !== next && !(full && group.category === category) && !tooSimilar(group, next));
  }
  return chosen;
}

/** Los grupos (que dicen algo) a los que pertenecen todos estos elementos. */
export function sharedBy(catalog: Catalog, ids: readonly string[]): PlayGroup[] {
  return catalog.usable.filter((group) => ids.every((id) => group.members.has(id)));
}
