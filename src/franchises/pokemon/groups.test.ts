import { beforeAll, describe, expect, it } from 'vitest';
import type { DailyContext } from '@/engine/daily';
import { catalogOf, type Catalog } from '@/modes/group-catalog/catalog';
import { buildBoard, countPartitions, hasSolvedRow } from '@/modes/group-puzzle/logic';
import { SIZES } from '@/modes/group-puzzle/types';
import { buildRounds, CREW, isFair, ROUNDS } from '@/modes/odd-one-out/logic';
import { buildVenn, REGIONS } from '@/modes/venn/logic';
import { loadFranchiseData, type FranchiseData } from '../data';
import { pokemonConfig } from './config';

// Los tres modos de grupos con los datos reales: muchos días, todas las dificultades, todas las generaciones y cada una sola.

const series: readonly string[] = pokemonConfig.series;
const modeOf = (slug: string) => pokemonConfig.modes.find((mode) => mode.slug === slug)!;
const puzzle = modeOf('conexiones') as Extract<(typeof pokemonConfig.modes)[number], { slug: 'conexiones' }>;
const odd = modeOf('impostor') as Extract<(typeof pokemonConfig.modes)[number], { slug: 'impostor' }>;
const venn = modeOf('diagrama') as Extract<(typeof pokemonConfig.modes)[number], { slug: 'diagrama' }>;

let data: FranchiseData;
const catalogs = new Map<string, Catalog>();
beforeAll(async () => {
  data = (await loadFranchiseData('pokemon'))!;
  for (const active of [series, ...series.map((id) => [id])]) catalogs.set(active.length > 1 ? 'all' : active[0], catalogOf(data.groups!, data.entities, active));
});

const days = (count: number) => Array.from({ length: count }, (_, index) => 340 + index);
const ctx = (mode: string, filterKey: string, day: number): DailyContext => ({ franchise: 'pokemon', mode, filterKey, day });
/** Todas las generaciones durante 60 días y cada una sola durante 8. */
const cases = () => [...catalogs].flatMap(([key, catalog]) => days(key === 'all' ? 60 : 8).map((day) => ({ key, catalog, day })));
/** Cada generación sola durante 60 días: donde faltan grupos y los retos difíciles se quedaban sin armar. */
const soloCases = () => [...catalogs].filter(([key]) => key !== 'all').flatMap(([key, catalog]) => days(60).map((day) => ({ key, catalog, day })));

describe('Conexiones', () => {
  it('siempre hay tablero, con una única solución y sin dudosos', () => {
    puzzle.groupPuzzle.difficulties.forEach((difficulty, level) => {
      for (const size of SIZES) {
        for (const { key, catalog, day } of cases()) {
          const where = `${key} c${size}d${level + 1} día ${day}`;
          const board = buildBoard(catalog, ctx('conexiones', `${key}~c${size}d${level + 1}`, day), { size, ...difficulty });
          expect(board, where).not.toBeNull();
          const groups = board!.groups.map(({ id }) => catalog.all.find((group) => group.id === id)!);
          expect(new Set(board!.start).size, where).toBe(size * size);
          // Con una sola generación puede sumar niveles anteriores (nunca uno más difícil que el pedido).
          expect(groups.every((group) => group.level <= Math.max(...difficulty.levels)), where).toBe(true);
          if (key === 'all') expect(groups.every((group) => (difficulty.levels as readonly number[]).includes(group.level)), where).toBe(true);
          const options = board!.start.map((id) => groups.flatMap((group, index) => (group.members.has(id) ? [index] : [])));
          expect(countPartitions(options, size, size), where).toBe(1);
          if (!difficulty.crossings) expect(options.every((fits) => fits.length === 1), where).toBe(true);
          expect(board!.start.some((id) => groups.some((group) => group.doubtful.has(id))), where).toBe(false);
          expect(hasSolvedRow(board!.start, board!.groups, size), where).toBe(false);
        }
      }
    });
  }, 60_000);

  it('los grupos de formas del tablero llevan la imagen de la forma de cada integrante', () => {
    let withForms = 0;
    for (const size of SIZES) {
      puzzle.groupPuzzle.difficulties.forEach((difficulty, level) => {
        for (const day of days(40)) {
          const board = buildBoard(catalogs.get('all')!, ctx('conexiones', `all~c${size}d${level + 1}`, day), { size, ...difficulty });
          for (const group of board!.groups) {
            if (group.category !== 'Formas') {
              expect(group.images, group.id).toBeUndefined();
              continue;
            }
            withForms += 1;
            for (const member of group.members) expect(group.images, `${group.id} día ${day}: ${member}`).toHaveProperty(member);
          }
        }
      });
    }
    expect(withForms).toBeGreaterThan(20);
  }, 60_000);

  it('Normal y Difícil en 5 × 5 se arman todos los días con cada generación sola', () => {
    for (const level of [1, 2]) {
      const difficulty = puzzle.groupPuzzle.difficulties[level];
      for (const { key, catalog, day } of soloCases()) {
        const board = buildBoard(catalog, ctx('conexiones', `${key}~c5d${level + 1}`, day), { size: 5, ...difficulty });
        expect(board, `${key} c5d${level + 1} día ${day}`).not.toBeNull();
      }
    }
  }, 120_000);

  it('las difíciles tienen cruces casi todos los días', () => {
    const catalog = catalogs.get('all')!;
    for (const level of [1, 2]) {
      const difficulty = puzzle.groupPuzzle.difficulties[level];
      const crossed = days(60).filter((day) => {
        const board = buildBoard(catalog, ctx('conexiones', `all~c4d${level + 1}`, day), { size: 4, ...difficulty })!;
        return board.start.some((id) => board.groups.filter((group) => catalog.all.find((item) => item.id === group.id)!.members.has(id)).length > 1);
      });
      expect(crossed.length).toBeGreaterThan(54);
    }
  });

  it('el mismo día y los mismos filtros dan siempre el mismo tablero', () => {
    const build = (groups = data.groups!, entities = data.entities) =>
      buildBoard(catalogOf(groups, entities, series), ctx('conexiones', 'all~c4d2', 348), { size: 4, ...puzzle.groupPuzzle.difficulties[1] });
    expect(build([...data.groups!].reverse(), [...data.entities].reverse())).toEqual(build());
  });
});

describe('Impostor', () => {
  it('diez rondas con una sola respuesta, mirando todos los grupos', () => {
    odd.oddOneOut.difficulties.forEach((difficulty, level) => {
      for (const { key, catalog, day } of cases()) {
        const where = `${key} d${level + 1} día ${day}`;
        const rounds = buildRounds(catalog, ctx('impostor', `${key}~d${level + 1}`, day), difficulty);
        expect(rounds, where).toHaveLength(ROUNDS);
        for (const round of rounds!) {
          expect(new Set(round.tiles).size, where).toBe(CREW + 1);
          expect(round.tiles, where).toContain(round.odd);
          expect(round.reasons.length, where).toBeGreaterThan(0);
          expect(isFair(round.tiles, round.odd, catalog), `${where}: ${round.tiles.join(' ')}`).toBe(true);
        }
      }
    });
  }, 60_000);
});

describe('Venn', () => {
  it('siempre hay reto, con alguien en cada una de las ocho zonas', () => {
    venn.venn.difficulties.forEach(({ levels }, level) => {
      for (const { key, catalog, day } of cases()) {
        const where = `${key} d${level + 1} día ${day}`;
        const reto = buildVenn(catalog, ctx('diagrama', `${key}~d${level + 1}`, day), levels);
        expect(reto, where).not.toBeNull();
        expect(Object.values(reto!.solution).sort(), where).toEqual(Array.from({ length: REGIONS }, (_, region) => region));
        const groups = reto!.circles.map(({ id }) => catalog.all.find((group) => group.id === id)!);
        for (const id of reto!.tiles) {
          expect(groups.reduce((region, group, index) => (group.members.has(id) ? region | (1 << index) : region), 0), where).toBe(reto!.solution[id]);
          expect(groups.some((group) => group.doubtful.has(id)), where).toBe(false);
        }
      }
    });
  }, 60_000);
});

describe('Venn con una sola generación', () => {
  it('Normal y Difícil se arman los 60 días con cada generación sola', () => {
    for (const level of [1, 2]) {
      const { levels } = venn.venn.difficulties[level];
      for (const { key, catalog, day } of soloCases()) {
        const reto = buildVenn(catalog, ctx('diagrama', `${key}~d${level + 1}`, day), levels);
        expect(reto, `${key} d${level + 1} día ${day}`).not.toBeNull();
      }
    }
  }, 240_000);
});
