import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Entity } from '../../../src/engine/types';
import { branches, curatedGroupSchema, damageFrom, evolvesWhen, formImages, groupSchema, isRegionalForm, lineOf, onlyAt, type EvolutionDetail, type GroupChainLink, type GroupType } from './groups';

const DATA = path.resolve(import.meta.dirname, '..', '..', '..', 'data', 'pokemon');
const read = (file: string): unknown => JSON.parse(readFileSync(path.join(DATA, file), 'utf8'));
const entities = read('entities.json') as Entity[];
const groups = z.array(groupSchema).parse(read('groups.json'));
const curated = z.array(curatedGroupSchema).parse(read('source/groups.json'));
const group = (id: string) => {
  const found = groups.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Falta el grupo ${id}`);
  return found;
};

const detail = (over: Partial<EvolutionDetail> = {}): EvolutionDetail => ({ trigger: { name: 'level-up' }, ...over });
const link = (name: string, details: EvolutionDetail[] = [], ...next: GroupChainLink[]): GroupChainLink => ({ species: { name }, evolution_details: details, evolves_to: next });
const stone = (name: string, form?: string) => detail({ trigger: { name: 'use-item' }, item: { name }, ...(form ? { required_pokemon_form: { name: form } } : {}) });

describe('reglas de los grupos de evolución', () => {
  it('cuenta al que evoluciona, no al resultado', () => {
    const chain = link('a', [], link('b', [stone('fire-stone')]));
    expect(evolvesWhen([chain], (entry) => entry.item?.name === 'fire-stone')).toEqual({ members: ['a'], doubtful: [] });
  });

  it('una evolución que solo existe en una forma regional queda como dudosa', () => {
    const chain = link('vulpix', [], link('ninetales', [stone('fire-stone'), stone('ice-stone', 'vulpix-alola')]));
    expect(evolvesWhen([chain], (entry) => entry.item?.name === 'ice-stone')).toEqual({ members: [], doubtful: ['vulpix'] });
    expect(evolvesWhen([chain], (entry) => entry.trigger.name === 'use-item')).toEqual({ members: ['vulpix'], doubtful: [] });
  });

  it('una rama que es solo regional no hace ramificada a la especie base', () => {
    const twoWays = link('a', [], link('b', [detail()]), link('c', [detail()]));
    const regional = link('d', [], link('e', [detail()]), link('f', [detail({ required_pokemon_form: { name: 'd-galar' } })]));
    expect(branches([twoWays, regional])).toEqual({ members: ['a'], doubtful: ['d'] });
  });

  it('si la misma evolución se logra a cualquier hora, la condición de horario es dudosa', () => {
    const always = link('a', [], link('b', [detail({ time_of_day: 'night' })]));
    const either = link('c', [], link('d', [detail({ time_of_day: 'night' }), detail({ time_of_day: 'day' })]));
    expect(onlyAt([always, either], 'night')).toEqual({ members: ['a'], doubtful: ['c'] });
  });

  it('una línea trae a toda la cadena', () => {
    expect(lineOf([link('a', [], link('b', [], link('c')))], 'b')).toEqual(['a', 'b', 'c']);
    expect(() => lineOf([], 'a')).toThrow();
  });
});

describe('formas y debilidades', () => {
  it('las gorras de Pikachu no son formas regionales', () => {
    expect(isRegionalForm('pikachu-alola-cap', 'alola')).toBe(false);
    expect(isRegionalForm('raichu-alola', 'alola')).toBe(true);
    expect(isRegionalForm('darmanitan-galar-standard', 'galar')).toBe(true);
  });

  it('multiplica los dos tipos', () => {
    const type = (none: string[], half: string[], twice: string[]): GroupType => {
      const list = (names: string[]) => names.map((name) => ({ name, url: '' }));
      return { name: '', names: [], damage_relations: { no_damage_from: list(none), half_damage_from: list(half), double_damage_from: list(twice) } };
    };
    expect(damageFrom('x', [type([], [], ['x']), type([], [], ['x'])])).toBe(4);
    expect(damageFrom('x', [type([], ['x'], []), type([], [], ['x'])])).toBe(1);
    expect(damageFrom('x', [type(['x'], [], []), type([], [], ['x'])])).toBe(0);
  });
});

describe('data/pokemon/groups.json', () => {
  const known = new Set(entities.map((entity) => entity.id));

  it('los ids son únicos y cada lista nombra Pokémon que existen, sin repetidos ni dudosos que además sean miembros', () => {
    expect(new Set(groups.map((entry) => entry.id)).size).toBe(groups.length);
    for (const entry of groups) {
      expect(entry.members.filter((id) => !known.has(id)), entry.id).toEqual([]);
      expect(new Set(entry.members).size, entry.id).toBe(entry.members.length);
      expect((entry.doubtful ?? []).filter((id) => !known.has(id) || entry.members.includes(id)), entry.id).toEqual([]);
    }
  });

  it('tiene tres niveles (fácil, normal y difícil) y ningún grupo huevo', () => {
    expect([...new Set(groups.map((entry) => entry.level))].sort()).toEqual([1, 2, 3]);
    expect(groups.some((entry) => entry.category === 'Grupo huevo' || entry.id.startsWith('huevo-'))).toBe(false);
    expect(new Set(groups.map((entry) => entry.category)).size).toBe(15);
    expect(() => groupSchema.parse({ ...group('tipo-fuego'), level: 4 })).toThrow();
  });

  it('lo curado a mano está entero y sin verificar hasta que lo revise el usuario', () => {
    for (const entry of curated) {
      const built = group(entry.id);
      expect(built.verified, entry.id).toBe(entry.verified);
      for (const member of entry.members ?? []) expect(built.members, entry.id).toContain(member);
    }
    expect(groups.filter((entry) => !entry.verified).map((entry) => entry.id).sort()).toEqual(curated.filter((entry) => !entry.verified).map((entry) => entry.id).sort());
  });

  it('los de tipo y generación coinciden con las entidades', () => {
    const fire = entities.filter((entity) => entity.attrs.tipo1 === 'Fuego' || entity.attrs.tipo2 === 'Fuego').map((entity) => entity.id);
    expect(group('tipo-fuego').members).toEqual(fire);
    expect(groups.filter((entry) => entry.category === 'Generación').reduce((sum, entry) => sum + entry.members.length, 0)).toBe(entities.length);
  });

  it('casos conocidos', () => {
    expect(group('debilidad-electrico').members).toContain('gyarados');
    expect(group('debilidad-roca').members).toContain('charizard');
    expect(group('evolucionan-con-piedra-agua').members).toEqual(['poliwhirl', 'shellder', 'staryu', 'eevee', 'lombre', 'panpour']);
    expect(group('evolucionan-con-piedra').doubtful).toContain('sandshrew');
    expect(group('legendarios').doubtful).toContain('mew');
    expect(group('sin-evolucion').doubtful).toEqual(expect.arrayContaining(['farfetchd', 'corsola', 'qwilfish', 'basculin']));
    expect(group('iniciales').members).toHaveLength(81);
    expect(group('megaevolucion').members).not.toContain('yanmega');
  });
});

describe('imágenes de las formas', () => {
  const statForms = read('stat-forms.json') as Entity[];
  const PUBLIC = path.resolve(DATA, '..', '..', 'public', 'img');
  const FORM_GROUPS = ['megaevolucion', 'gigamax', 'forma-regional', 'forma-de-alola', 'forma-de-galar', 'forma-de-hisui'];

  it('solo los grupos de formas llevan imágenes, una por integrante, y todos los archivos existen', () => {
    expect(groups.filter((entry) => entry.images).map((entry) => entry.id).sort()).toEqual([...FORM_GROUPS].sort());
    for (const id of FORM_GROUPS) {
      const entry = group(id);
      expect(entry.category, id).toBe('Formas');
      expect(Object.keys(entry.images ?? {}).sort(), id).toEqual([...entry.members].sort());
      for (const stem of Object.values(entry.images ?? {})) {
        for (const size of [256, 512]) expect(existsSync(path.join(PUBLIC, `${stem}-${size}.webp`)), `${id}: ${stem}-${size}`).toBe(true);
      }
    }
  });

  it('elige la primera forma que corresponde al grupo', () => {
    expect(group('megaevolucion').images).toMatchObject({
      charizard: 'pokemon/stat-forms/charizard-mega-x',
      raichu: 'pokemon/stat-forms/raichu-mega-x',
      mewtwo: 'pokemon/stat-forms/mewtwo-mega-x',
    });
    expect(group('forma-de-galar').images).toMatchObject({ darmanitan: 'pokemon/stat-forms/darmanitan-galar-standard', meowth: 'pokemon/stat-forms/meowth-galar' });
    expect(group('forma-regional').images).toMatchObject({ tauros: 'pokemon/stat-forms/tauros-paldea-combat-breed', meowth: 'pokemon/stat-forms/meowth-alola' });
    expect(group('forma-de-alola').images?.meowth).toBe('pokemon/stat-forms/meowth-alola');
    expect(group('forma-de-hisui').images?.growlithe).toBe('pokemon/stat-forms/growlithe-hisui');
  });

  it('las Gigamax son imágenes propias: no se suman a stat-forms.json, que alimenta a Fusión', () => {
    expect(statForms.some((entry) => /gmax/.test(entry.id))).toBe(false);
    expect(group('gigamax').images?.charizard).toBe('pokemon/gigamax/charizard-gmax');
    expect(Object.values(group('gigamax').images ?? {}).every((stem) => stem.startsWith('pokemon/gigamax/'))).toBe(true);
  });

  it('formImages asocia cada forma con su especie por el número y respeta el orden del archivo', () => {
    const species = (id: string, numero: number) => ({ id, name: { es: id }, aliases: [], series: ['g1'], image: `pokemon/${id}`, attrs: { numero } }) as unknown as Entity;
    const form = (id: string, numero: number) => ({ ...species(id, numero), image: `pokemon/stat-forms/${id}` });
    const base = [species('a', 1), species('b', 2)];
    const forms = [form('a-mega-x', 1), form('a-mega-y', 1), form('b-alola', 2)];
    expect(formImages(['a', 'b'], forms, base, (name) => /-mega(-|$)/.test(name))).toEqual({ a: 'pokemon/stat-forms/a-mega-x' });
    expect(formImages(['b'], forms, base, () => true)).toEqual({ b: 'pokemon/stat-forms/b-alola' });
  });
});
