import { describe, expect, it } from 'vitest';
import { mulberry32 } from '@/engine/rng';
import type { Entity } from '@/engine/types';
import { cachedCatalogs, catalogOf, groupsFor, levelSteps, pickGroups, sharedBy, tooSimilar } from './catalog';
import type { CatalogGroup } from './types';

const entities = Array.from({ length: 40 }, (_, index): Entity => ({ id: `e${String(index).padStart(2, '0')}`, name: { es: `E${index}` }, aliases: [], series: [index < 20 ? 's1' : 's2'], attrs: {} }));
const ids = (from: number, to: number) => entities.slice(from, to).map((entity) => entity.id);
const group = (id: string, members: string[], over: Partial<CatalogGroup> = {}): CatalogGroup => ({ id, name: id, category: id, level: 1, members, verified: true, ...over });

describe('levelSteps', () => {
  it('primero los niveles de la dificultad y después, de a uno, los anteriores', () => {
    expect(levelSteps([1])).toEqual([[1]]);
    expect(levelSteps([1, 2])).toEqual([[1, 2]]);
    expect(levelSteps([2, 3])).toEqual([[2, 3], [2, 3, 1]]);
    expect(levelSteps([3])).toEqual([[3], [3, 2], [3, 2, 1]]);
  });
});

describe('catalogOf', () => {
  it('cuenta solo a los miembros de las series activas', () => {
    const catalog = catalogOf([group('a', ids(15, 25))], entities, ['s1']);
    expect(catalog.usable[0].available).toEqual(ids(15, 20));
    expect(catalog.usable[0].members.size).toBe(10);
  });

  it('descarta los que quedan chicos y los que juntan a más de la mitad', () => {
    const catalog = catalogOf([group('chico', ids(17, 25)), group('todos', ids(0, 20)), group('bien', ids(0, 8))], entities, ['s1']);
    expect(catalog.usable.map(({ id }) => id)).toEqual(['bien']);
    expect(catalog.all).toHaveLength(3);
  });

  it('no depende del orden de los datos', () => {
    const groups = [group('b', ids(0, 6)), group('a', ids(6, 12))];
    const order = (list: CatalogGroup[], pool: Entity[]) => catalogOf(list, pool, ['s1']).usable.map((item) => [item.id, item.available]);
    expect(order(groups, entities)).toEqual(order([...groups].reverse(), [...entities].reverse()));
  });

  it('la misma combinación de series devuelve el mismo catálogo', () => {
    const catalogFor = cachedCatalogs([group('a', ids(0, 6))], entities);
    expect(catalogFor(['s1'])).toBe(catalogFor(['s1']));
    expect(catalogFor(['s1'])).not.toBe(catalogFor(['s1', 's2']));
  });
});

describe('elegir grupos', () => {
  const catalog = catalogOf(
    [group('piedra', ids(0, 8)), group('piedra-fuego', ids(0, 4)), group('x', ids(8, 14), { category: 'c', level: 2 }), group('y', ids(14, 19), { category: 'c' }), group('z', ids(20, 26), { category: 'c' })],
    entities,
    ['s1', 's2'],
  );

  it('dos grupos casi iguales no van juntos', () => {
    const [piedra, fuego] = ['piedra', 'piedra-fuego'].map((id) => catalog.all.find((item) => item.id === id)!);
    expect(tooSimilar(piedra, fuego)).toBe(true);
    for (let seed = 0; seed < 60; seed++) {
      const chosen = pickGroups(mulberry32(seed), catalog.usable, 3)!;
      expect(chosen.filter(({ id }) => id.startsWith('piedra')).length).toBeLessThan(2);
      expect(chosen.filter(({ category }) => category === 'c').length).toBeLessThanOrEqual(2);
    }
  });

  it('sin grupos suficientes devuelve null', () => {
    expect(pickGroups(mulberry32(1), catalog.usable, 4)).toBeNull();
  });

  it('filtra por nivel y por tamaño', () => {
    expect(groupsFor(catalog, [2], 4).map(({ id }) => id)).toEqual(['x']);
    expect(groupsFor(catalog, [1, 2], 7).map(({ id }) => id)).toEqual(['piedra']);
  });

  it('dice qué comparten varios elementos', () => {
    expect(sharedBy(catalog, ids(0, 3)).map(({ id }) => id)).toEqual(['piedra', 'piedra-fuego']);
    expect(sharedBy(catalog, ['e00', 'e20'])).toEqual([]);
  });
});
