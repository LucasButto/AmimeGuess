// Pruebas sobre los datos reales de Pokémon (data/pokemon/): lo que los tests
// de la lógica no pueden ver, como que ninguna pista revele su respuesta o que
// con ciertos filtros un modo no alcance el pool mínimo.

import { describe, expect, it } from 'vitest';
import { defaultMinPool, hasMinimumPool } from '@/engine/filters';
import type { Content, Entity } from '@/engine/types';
import { MAX_ROUNDS, buildRounds, metricOfDay, poolOf } from '@/modes/higher-lower/logic';
import { candidatesOf as revealCandidates, itemsOf, lineStates } from '@/modes/reveal-list/logic';
import { candidatesOf } from '@/modes/text-clue/logic';
import { leaksName, nameVariants } from '../../../scripts/data/pokemon/transform.ts';
import entitiesJson from '../../../data/pokemon/entities.json';
import contentJson from '../../../data/pokemon/content.json';
import type { ModeConfig } from '../types';
import { pokemonConfig } from './config';

const entities = entitiesJson as Entity[];
const contents = contentJson as Content[];
const byId = new Map(entities.map((entity) => [entity.id, entity]));

/** Todas las formas en que el nombre de un Pokémon puede aparecer escrito. */
function namesOf(entity: Entity): string[] {
  return nameVariants([entity.name.es, entity.name.en, entity.id, ...entity.aliases].filter((name): name is string => name !== undefined));
}

const dex = contents.filter((content) => content.kind === 'dex');
const moves = contents.filter((content) => content.kind === 'signature-move');

const modes: readonly ModeConfig[] = pokemonConfig.modes;

function modeConfig(slug: string) {
  const textClue = modes.find((mode) => mode.slug === slug)?.textClue;
  if (!textClue) throw new Error(`${slug} no tiene config de text-clue`);
  return textClue;
}

describe('descripciones de la Pokédex', () => {
  it('hay descripciones para la mayoría de los Pokémon', () => {
    expect(dex.length).toBeGreaterThan(800);
  });

  it('ninguna contiene el nombre del Pokémon que describe', () => {
    const leaks = dex.filter((content) => {
      const entity = byId.get(content.entityId ?? '');
      return entity !== undefined && leaksName(String(content.payload.text), namesOf(entity));
    });
    expect(leaks.map((content) => content.id)).toEqual([]);
  });
});

describe('movimientos insignia', () => {
  it('hay movimientos y todos pertenecen a un Pokémon que existe', () => {
    expect(moves.length).toBeGreaterThan(150);
    for (const move of moves) expect(byId.has(move.entityId ?? ''), move.id).toBe(true);
  });

  it('ni el nombre ni el texto revelan a ninguno de los Pokémon que lo aprenden', () => {
    const leaks = moves.filter((move) => {
      const learners = [move.entityId ?? '', ...(move.payload.accepts as string[])].flatMap((id) => {
        const entity = byId.get(id);
        return entity ? namesOf(entity) : [];
      });
      const text = `${String(move.payload.name)}. ${String(move.payload.description ?? '')}`;
      return leaksName(text, learners);
    });
    expect(leaks.map((move) => move.id)).toEqual([]);
  });

  it('las respuestas equivalentes son recíprocas: si A acepta a B, B tiene el mismo movimiento y acepta a A', () => {
    const problems: string[] = [];
    for (const move of moves) {
      for (const otherId of move.payload.accepts as string[]) {
        const other = moves.find((candidate) => candidate.entityId === otherId && candidate.payload.name === move.payload.name);
        if (!other) problems.push(`${move.id}: ${otherId} no tiene el movimiento "${String(move.payload.name)}"`);
        else if (!(other.payload.accepts as string[]).includes(move.entityId ?? '')) problems.push(`${move.id}: ${otherId} no lo acepta de vuelta`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('un Pokémon y sus equivalentes comparten un mismo movimiento solo si son de una misma línea evolutiva', () => {
    // Las respuestas equivalentes de un movimiento son los aprendices de una línea: comparten tipo y nombre.
    for (const move of moves) {
      for (const otherId of move.payload.accepts as string[]) {
        const other = moves.find((candidate) => candidate.entityId === otherId && candidate.payload.name === move.payload.name);
        expect(other?.payload.type, move.id).toBe(move.payload.type);
      }
    }
  });
});

describe('pools con los filtros', () => {
  const all = pokemonConfig.series;
  const minimum = defaultMinPool('text-clue');

  it('Descripción y Movimiento insignia alcanzan el mínimo con todas las series', () => {
    for (const slug of ['descripcion', 'movimiento-insignia']) {
      expect(hasMinimumPool(candidatesOf(entities, contents, all, modeConfig(slug)).length, minimum), slug).toBe(true);
    }
  });

  it('Movimiento insignia con solo g3 no alcanza el mínimo: el marco muestra el aviso en vez del juego', () => {
    const pool = candidatesOf(entities, contents, ['g3'], modeConfig('movimiento-insignia'));
    expect(pool.length).toBeGreaterThan(0);
    expect(hasMinimumPool(pool.length, minimum)).toBe(false);
  });

  it('Descripción con solo g9 alcanza el mínimo con los textos de WikiDex (PokéAPI no trae los de g9)', () => {
    const pool = candidatesOf(entities, contents, ['g9'], modeConfig('descripcion'));
    expect(hasMinimumPool(pool.length, minimum)).toBe(true);
    for (const candidate of pool) {
      expect(candidate.contents.every((content) => !content.verified), candidate.id).toBe(true);
    }
  });

  it('con una serie apagada no aparece nada de ella, ni respuestas ni equivalentes', () => {
    const active = all.filter((id) => id !== 'g1');
    for (const slug of ['descripcion', 'movimiento-insignia']) {
      const pool = candidatesOf(entities, contents, active, modeConfig(slug));
      expect(pool.some((candidate) => candidate.entity.series.every((series) => series === 'g1')), slug).toBe(false);
      for (const candidate of pool) {
        expect(candidate.contents.every((content) => content.series !== 'g1'), `${slug}/${candidate.id}`).toBe(true);
      }
    }
  });

  it('solo un Pokémon con movimiento insignia puede ser la respuesta de ese modo', () => {
    const withMove = new Set(moves.map((move) => move.entityId));
    const pool = candidatesOf(entities, contents, all, modeConfig('movimiento-insignia'));
    expect(pool.length).toBe(withMove.size);
    for (const candidate of pool) expect(withMove.has(candidate.id)).toBe(true);
  });
});

describe('Moveset', () => {
  const movesets = contents.filter((content) => content.kind === 'moveset');
  const config = () => {
    const revealList = modes.find((mode) => mode.slug === 'moveset')?.revealList;
    if (!revealList) throw new Error('moveset no tiene config de reveal-list');
    return revealList;
  };

  it('casi todos los Pokémon tienen uno, con 4 movimientos distintos', () => {
    expect(movesets.length).toBeGreaterThan(1000);
    for (const moveset of movesets) {
      const items = itemsOf(moveset, 'items');
      expect(items, moveset.id).toHaveLength(4);
      expect(new Set(items).size, moveset.id).toBe(4);
    }
  });

  it('ningún movimiento contiene el nombre del Pokémon', () => {
    const leaks = movesets.filter((moveset) => {
      const entity = byId.get(moveset.entityId ?? '');
      return entity !== undefined && leaksName(itemsOf(moveset, 'items').join('. '), namesOf(entity));
    });
    expect(leaks.map((moveset) => moveset.id)).toEqual([]);
  });

  it('cada Moveset es de un Pokémon que existe y de su serie', () => {
    for (const moveset of movesets) {
      const entity = byId.get(moveset.entityId ?? '');
      expect(entity, moveset.id).toBeDefined();
      expect(entity?.series, moveset.id).toContain(moveset.series);
    }
  });

  it('alcanza el pool mínimo con todas las series y con cualquiera sola', () => {
    const minimum = defaultMinPool('reveal-list');
    expect(hasMinimumPool(revealCandidates(entities, contents, pokemonConfig.series, config()).length, minimum)).toBe(true);
    for (const generation of pokemonConfig.series) {
      const pool = revealCandidates(entities, contents, [generation], config());
      expect(hasMinimumPool(pool.length, minimum), generation).toBe(true);
    }
  });

  it('los Pokémon con menos de 4 movimientos no pueden ser la respuesta, pero sí un intento', () => {
    const pool = revealCandidates(entities, contents, pokemonConfig.series, config());
    for (const id of ['ditto', 'unown', 'smeargle']) {
      expect(pool.some((candidate) => candidate.id === id), id).toBe(false);
      expect(byId.has(id), id).toBe(true);
    }
  });

  it('las pistas aparte salen de atributos que tienen todas las respuestas y se desbloquean de menos a más', () => {
    const hints = config().hints ?? [];
    expect(hints.map((hint) => hint.label)).toEqual(['Tipos', 'Inicial', 'Generación']);
    expect(hints.map((hint) => hint.after)).toEqual([...hints.map((hint) => hint.after)].sort((a, b) => a - b));
    for (const candidate of revealCandidates(entities, contents, pokemonConfig.series, config())) {
      expect(lineStates(hints, Infinity, candidate.entity, candidate.contents[0]), candidate.id).toHaveLength(hints.length);
    }
  });

  it('con una serie apagada no aparece nada de ella', () => {
    const active = pokemonConfig.series.filter((id) => id !== 'g9');
    const pool = revealCandidates(entities, contents, active, config());
    expect(pool.some((candidate) => candidate.entity.series.includes('g9'))).toBe(false);
  });
});

describe('Silueta', () => {
  it('es un solo modo: el zoom sobre la sombra del Pokémon, sin un Zoom aparte', () => {
    const variants = Object.fromEntries(modes.filter((mode) => mode.engine === 'image-reveal').map((mode) => [mode.slug, mode.imageReveal?.variant]));
    expect(variants.silueta).toBe('zoom-silhouette');
    expect(modes.some((mode) => mode.slug === 'zoom')).toBe(false);
  });

  it('el zoom parte cerca y se abre por pasos, sin llegar a mostrar todo el Pokémon', () => {
    const scales = modes.find((mode) => mode.slug === 'silueta')?.imageReveal?.zoomScales ?? [];
    expect(scales).toHaveLength(6);
    expect(scales.every((scale, index) => index === 0 || scale < scales[index - 1])).toBe(true);
    // El de siempre terminaba en 1,15 (casi todo) y parte de 3,2.
    expect(scales[0]).toBeGreaterThan(3.2);
    expect(scales.at(-1)).toBeGreaterThanOrEqual(1.5);
  });
});

describe('Carta', () => {
  const config = () => {
    const imageReveal = modes.find((mode) => mode.slug === 'carta')?.imageReveal;
    if (!imageReveal) throw new Error('carta no tiene config de image-reveal');
    return imageReveal;
  };

  it('el desenfoque baja por pasos y nunca deja la carta nítida', () => {
    const levels = config().blurLevels ?? [];
    expect(levels).toHaveLength(6);
    expect(levels.every((level, index) => index === 0 || level < levels[index - 1])).toBe(true);
    // Con 0,23 rem en la cuarta pista ya se leía el nombre; el último paso queda por encima de lo que se leía.
    expect(levels[3]).toBeGreaterThanOrEqual(0.6);
    expect(levels.at(-1)).toBeGreaterThanOrEqual(0.25);
  });

  it('toda la carta, también el nombre de arriba, usa el mismo desenfoque (sin franja aparte)', () => {
    expect(config().alwaysBlurred ?? []).toHaveLength(0);
  });
});

describe('Mayor o Menor', () => {
  const config = () => {
    const higherLower = modes.find((mode) => mode.slug === 'mayor-o-menor')?.higherLower;
    if (!higherLower) throw new Error('mayor-o-menor no tiene config de higher-lower');
    return higherLower;
  };

  it('los 1025 Pokémon tienen peso, altura y total de estadísticas', () => {
    const pool = poolOf(entities, pokemonConfig.series, config().metrics);
    expect(pool).toHaveLength(entities.length);
  });

  it('alterna las medidas por día: peso, altura, total, cada estadística base y el número', () => {
    const metrics = config().metrics;
    const keys = ['peso', 'altura', 'totalEstadisticas', 'ps', 'ataque', 'defensa', 'ataqueEspecial', 'defensaEspecial', 'velocidad', 'numero'];
    expect(metrics.map((metric) => metric.key)).toEqual(keys);
    expect([0, 1, 2, 9, 10].map((day) => metricOfDay(metrics, day).key)).toEqual(['peso', 'altura', 'totalEstadisticas', 'numero', 'peso']);
  });

  it('cada medida tiene nombre corto o es lo bastante corta para un botón', () => {
    for (const metric of config().metrics) expect((metric.short ?? metric.label).length, metric.key).toBeLessThanOrEqual(16);
  });

  it('alcanza el pool mínimo con todas las series y con cualquiera sola', () => {
    const minimum = defaultMinPool('higher-lower');
    for (const active of [pokemonConfig.series, ...pokemonConfig.series.map((id) => [id])]) {
      expect(hasMinimumPool(poolOf(entities, active, config().metrics).length, minimum), active.join()).toBe(true);
    }
  });

  it('todas las medidas dan una secuencia completa y sin empates, todos los días probados', () => {
    for (const metric of config().metrics) {
      const pool = poolOf(entities, pokemonConfig.series, config().metrics);
      for (let day = 0; day < 40; day++) {
        const rounds = buildRounds(pool, metric.key, { franchise: 'pokemon', mode: 'mayor-o-menor', filterKey: 'all', day });
        expect(rounds, `${metric.key} día ${day}`).toHaveLength(MAX_ROUNDS);
        for (const round of rounds) expect(round.aValue).not.toBe(round.bValue);
      }
    }
  });

  it('con solo g1 no sale ningún Pokémon de otra generación', () => {
    const pool = poolOf(entities, ['g1'], config().metrics);
    for (let day = 0; day < 20; day++) {
      for (const round of buildRounds(pool, 'peso', { franchise: 'pokemon', mode: 'mayor-o-menor', filterKey: 'g1', day })) {
        expect(round.a.series).toContain('g1');
        expect(round.b.series).toContain('g1');
      }
    }
  });

  it('la secuencia de un día es la misma, sin importar el orden de los datos', () => {
    const ctx = { franchise: 'pokemon', mode: 'mayor-o-menor', filterKey: 'all', day: 279 };
    const ids = (rounds: ReturnType<typeof buildRounds>) => rounds.map((round) => `${round.a.id}-${round.b.id}`);
    const forward = poolOf(entities, pokemonConfig.series, config().metrics);
    const backward = poolOf([...entities].reverse(), pokemonConfig.series, config().metrics);
    expect(ids(buildRounds(backward, 'peso', ctx))).toEqual(ids(buildRounds(forward, 'peso', ctx)));
  });
});

describe('selector de Pokémon y Clásico', () => {
  it('cada Pokémon tiene su número de la Pokédex Nacional, del 1 al último, en orden', () => {
    expect(entities.map((entity) => entity.attrs.numero)).toEqual(entities.map((_, index) => index + 1));
  });

  it('el número no se sale de su generación: cada generación es un tramo seguido', () => {
    const generations = entities.map((entity) => entity.attrs.generacion as number);
    expect(generations).toEqual([...generations].sort((a, b) => a - b));
  });

  it('la inicial es la primera letra del nombre, sin acento y en mayúscula', () => {
    const strip = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '');
    for (const entity of entities) {
      expect(entity.attrs.inicial, entity.id).toBe(strip(entity.name.es).charAt(0).toUpperCase());
    }
  });

  it('los grupos huevo ya no se guardan: ninguna pantalla los usa', () => {
    for (const entity of entities) expect('gruposHuevo' in entity.attrs, entity.id).toBe(false);
  });

  it('el Clásico tiene la columna Inicial, y todas sus columnas existen en los datos', () => {
    const columns = modes.find((mode) => mode.slug === 'clasico')?.classic?.columns ?? [];
    const keys = columns.map((column) => column.key);
    expect(keys).toContain('inicial');
    for (const key of keys) expect(entities.every((entity) => key in entity.attrs), key).toBe(true);
    expect(columns.find((column) => column.key === 'inicial')?.compare).toBe('exact');
  });
});
