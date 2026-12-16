// Grupos de los modos Conexiones, Impostor y Venn de Pokémon (SPEC "Grupos"). Lógica pura: recibe lo
// que ya está en la caché de PokéAPI, las entidades y la lista curada, y devuelve los grupos. La corre `build-groups.ts`.
//
// `members` tiene TODOS los que cumplen: de esa lista completa salen la solución única y los "no pertenece". Cuando un
// caso es discutible (Vulpix usa la Piedra Hielo solo en Alola; Mew es singular, pero mucha gente lo llama legendario),
// va en `doubtful`: los juegos nunca lo usan junto a ese grupo, ni como miembro ni como trampa.

import { z } from 'zod';
import type { Entity } from '../../../src/engine/types.ts';

// --- Lo que se lee de PokéAPI ---------------------------------------------------

const named = z.object({ name: z.string(), url: z.string() });

export const groupSpeciesSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  gender_rate: z.number().int(),
  is_baby: z.boolean(),
  is_legendary: z.boolean(),
  is_mythical: z.boolean(),
  shape: named,
  evolution_chain: z.object({ url: z.string() }),
  varieties: z.array(z.object({ is_default: z.boolean(), pokemon: named })),
});
export type GroupSpecies = z.infer<typeof groupSpeciesSchema>;

const detailSchema = z.object({
  trigger: z.object({ name: z.string() }),
  item: z.object({ name: z.string() }).nullish(),
  min_happiness: z.number().nullish(),
  min_affection: z.number().nullish(),
  known_move: z.object({ name: z.string() }).nullish(),
  known_move_type: z.object({ name: z.string() }).nullish(),
  time_of_day: z.string().nullish(),
  region: z.object({ name: z.string() }).nullish(),
  required_pokemon_form: z.object({ name: z.string() }).nullish(),
  evolved_pokemon_form: z.object({ name: z.string() }).nullish(),
});
export type EvolutionDetail = z.infer<typeof detailSchema>;

export interface GroupChainLink {
  species: { name: string };
  evolution_details: EvolutionDetail[];
  evolves_to: GroupChainLink[];
}
const linkSchema: z.ZodType<GroupChainLink> = z.lazy(() =>
  z.object({ species: z.object({ name: z.string() }), evolution_details: z.array(detailSchema), evolves_to: z.array(linkSchema) }),
);
export const groupChainSchema = z.object({ id: z.number().int(), chain: linkSchema });

export const groupTypeSchema = z.object({
  name: z.string(),
  names: z.array(z.object({ name: z.string(), language: z.object({ name: z.string() }) })),
  damage_relations: z.object({
    no_damage_from: z.array(named),
    half_damage_from: z.array(named),
    double_damage_from: z.array(named),
  }),
});
export type GroupType = z.infer<typeof groupTypeSchema>;

// --- Lo curado a mano (data/pokemon/source/groups.json) ----------------------------

const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const level = z.number().int().min(1).max(3);

export const curatedGroupSchema = z
  .object({
    id,
    name: z.string().min(1),
    category: z.string().min(1),
    level,
    members: z.array(id).optional(),
    /** Especies de las que entra la línea evolutiva entera. */
    lines: z.array(id).optional(),
    doubtful: z.array(id).optional(),
    verified: z.boolean(),
  })
  .strict()
  .refine((group) => (group.members?.length ?? 0) + (group.lines?.length ?? 0) > 0, 'Un grupo curado necesita `members` o `lines`');
export type CuratedGroup = z.infer<typeof curatedGroupSchema>;

// --- Lo que se genera (data/pokemon/groups.json) -----------------------------------

export const groupSchema = z
  .object({
    id,
    name: z.string().min(1),
    category: z.string().min(1),
    level,
    members: z.array(id).min(4),
    doubtful: z.array(id).optional(),
    /** Los grupos de formas: de cada integrante, la imagen de la forma que nombra el grupo (se muestra al revelarlo). */
    images: z.record(id, z.string().regex(/^pokemon\/[a-z0-9-]+\/[a-z0-9-]+$/)).optional(),
    verified: z.boolean(),
  })
  .strict();
export type BuiltGroup = z.infer<typeof groupSchema>;

export const MIN_MEMBERS = 4;
/** Una combinación de dos tipos entra si la tienen al menos estos. */
export const MIN_TYPE_PAIR = 8;

const SHAPES: Readonly<Record<string, string>> = {
  ball: 'Cuerpo que es solo una cabeza',
  squiggle: 'Cuerpo serpentino',
  fish: 'Cuerpo con aletas',
  arms: 'Cabeza y brazos, sin piernas',
  blob: 'Cabeza sobre una base, sin patas',
  upright: 'Bípedos con cola',
  legs: 'Cabeza y piernas, sin brazos',
  quadruped: 'Cuadrúpedos',
  wings: 'Un solo par de alas',
  tentacles: 'Tentáculos o muchas patas',
  heads: 'Varios cuerpos en uno',
  humanoid: 'Bípedos sin cola',
  'bug-wings': 'Dos o más pares de alas',
  armor: 'Cuerpo de insecto, sin alas',
};

const STONES: ReadonlyArray<readonly [item: string, label: string]> = [
  ['fire-stone', 'Piedra Fuego'],
  ['water-stone', 'Piedra Agua'],
  ['thunder-stone', 'Piedra Trueno'],
  ['leaf-stone', 'Piedra Hoja'],
  ['moon-stone', 'Piedra Lunar'],
  ['sun-stone', 'Piedra Solar'],
  ['shiny-stone', 'Piedra Día'],
  ['dusk-stone', 'Piedra Noche'],
  ['ice-stone', 'Piedra Hielo'],
  ['dawn-stone', 'Piedra Alba'],
];
const STONE_ITEMS: ReadonlySet<string> = new Set(STONES.map(([item]) => item));

const REGIONS = [
  ['alola', 'Alola'],
  ['galar', 'Galar'],
  ['hisui', 'Hisui'],
  ['paldea', 'Paldea'],
] as const;
// El Basculin de raya blanca es la forma de Hisui, aunque su nombre no lo diga.
const REGIONAL = /-(alola|galar|hisui|paldea|white-striped)(-|$)/;

/** ¿Es esta forma la regional de `region`? Las gorras de Pikachu ("pikachu-alola-cap") no lo son. */
export function isRegionalForm(pokemon: string, region: string): boolean {
  return new RegExp(`-${region}(-|$)`).test(pokemon) && !/-cap$|totem/.test(pokemon);
}

/** ¿Esta manera de evolucionar es solo de una forma regional? Para la especie base no cuenta: el caso queda como dudoso. */
export function isRegionalDetail(detail: EvolutionDetail): boolean {
  return Boolean(detail.region) || REGIONAL.test(detail.required_pokemon_form?.name ?? '') || REGIONAL.test(detail.evolved_pokemon_form?.name ?? '');
}

interface Selection {
  readonly members: string[];
  readonly doubtful: string[];
}

/** Las especies que evolucionan cumpliendo `test`. Las que solo lo cumplen con una forma regional quedan como dudosas. */
export function evolvesWhen(chains: readonly GroupChainLink[], test: (detail: EvolutionDetail) => boolean): Selection {
  const members = new Set<string>();
  const doubtful = new Set<string>();
  const walk = (link: GroupChainLink) => {
    for (const next of link.evolves_to) {
      for (const detail of next.evolution_details) {
        if (test(detail)) (isRegionalDetail(detail) ? doubtful : members).add(link.species.name);
      }
      walk(next);
    }
  };
  chains.forEach(walk);
  return { members: [...members], doubtful: [...doubtful].filter((name) => !members.has(name)) };
}

/** Las especies que pueden evolucionar a más de una distinta; si alguna rama es solo regional, dudosas. */
export function branches(chains: readonly GroupChainLink[]): Selection {
  const members: string[] = [];
  const doubtful: string[] = [];
  const walk = (link: GroupChainLink) => {
    const base = link.evolves_to.filter((next) => next.evolution_details.length === 0 || next.evolution_details.some((detail) => !isRegionalDetail(detail)));
    if (base.length > 1) members.push(link.species.name);
    else if (link.evolves_to.length > 1) doubtful.push(link.species.name);
    link.evolves_to.forEach(walk);
  };
  chains.forEach(walk);
  return { members, doubtful };
}

/** La línea evolutiva entera de una especie. */
export function lineOf(chains: readonly GroupChainLink[], species: string): string[] {
  const names = (link: GroupChainLink): string[] => [link.species.name, ...link.evolves_to.flatMap(names)];
  const found = chains.map(names).find((line) => line.includes(species));
  if (found === undefined) throw new Error(`"${species}" no está en ninguna cadena evolutiva`);
  return found;
}

/** Cuánto multiplica un ataque de tipo `attack` contra esos tipos. */
export function damageFrom(attack: string, defending: readonly GroupType[]): number {
  return defending.reduce((total, type) => {
    const has = (list: readonly { name: string }[]) => list.some((entry) => entry.name === attack);
    const { no_damage_from: none, half_damage_from: half, double_damage_from: twice } = type.damage_relations;
    return total * (has(none) ? 0 : has(half) ? 0.5 : has(twice) ? 2 : 1);
  }, 1);
}

const slug = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const letters = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

/** De dónde salen las imágenes de las formas: las de `data/pokemon/stat-forms.json` y las Gigamax de `data/pokemon/gigamax.json`. */
export interface GroupForms {
  readonly statForms: readonly Entity[];
  /** Especie → imagen de su forma Gigamax. */
  readonly gigamax: Readonly<Record<string, string>>;
}

export interface GroupSources {
  readonly entities: readonly Entity[];
  readonly species: readonly GroupSpecies[];
  readonly chains: readonly GroupChainLink[];
  readonly types: readonly GroupType[];
  readonly curated: readonly CuratedGroup[];
  readonly forms?: GroupForms;
}

/**
 * De cada integrante, la imagen de la primera forma de `statForms` que cumple `test` (el orden del archivo manda: Charizard,
 * Raichu y Mewtwo, la Mega X; Darmanitan de Galar, la normal; Tauros de Paldea, la combatiente; Meowth, la de Alola antes que la
 * de Galar). La forma se asocia a su especie por el número de la Pokédex.
 */
export function formImages(members: readonly string[], statForms: readonly Entity[], entities: readonly Entity[], test: (pokemon: string) => boolean): Record<string, string> {
  const byNumber = new Map(entities.map((entity) => [entity.attrs.numero, entity.id]));
  const wanted = new Set(members);
  const images: Record<string, string> = {};
  for (const form of statForms) {
    const species = byNumber.get(form.attrs.numero);
    if (species === undefined || !wanted.has(species) || species in images || !test(form.id) || !form.image) continue;
    images[species] = form.image;
  }
  return images;
}

/** Todos los grupos, en un orden fijo; los miembros, en el de la Pokédex. Falla si una lista nombra a alguien que no existe. */
export function buildGroups({ entities, species, chains, types, curated, forms = { statForms: [], gigamax: {} } }: GroupSources): BuiltGroup[] {
  const order = new Map(entities.map((entity, index) => [entity.id, index]));
  const groups: BuiltGroup[] = [];
  const sorted = (ids: Iterable<string>, where: string): string[] => {
    const unique = [...new Set(ids)];
    const unknown = unique.filter((name) => !order.has(name));
    if (unknown.length > 0) throw new Error(`${where} nombra a quien no existe: ${unknown.join(', ')}`);
    return unique.sort((a, b) => order.get(a)! - order.get(b)!);
  };
  function push(group: { id: string; name: string; category: string; level: number; verified?: boolean }, members: Iterable<string>, doubtful: Iterable<string> = [], images: Readonly<Record<string, string>> = {}): void {
    const list = sorted(members, group.id);
    if (list.length < MIN_MEMBERS) return;
    const unsure = sorted(doubtful, group.id).filter((name) => !list.includes(name));
    const pictured = Object.fromEntries(list.filter((name) => name in images).map((name) => [name, images[name]]));
    groups.push({
      id: group.id,
      name: group.name,
      category: group.category,
      level: group.level,
      members: list,
      ...(unsure.length > 0 ? { doubtful: unsure } : {}),
      ...(Object.keys(pictured).length > 0 ? { images: pictured } : {}),
      verified: group.verified ?? true,
    });
  }
  const where = (test: (attrs: Entity['attrs'], entity: Entity) => boolean) => entities.filter((entity) => test(entity.attrs, entity)).map((entity) => entity.id);
  const speciesWhere = (test: (entry: GroupSpecies) => boolean) => species.filter(test).map((entry) => entry.name);
  const typesOf = (attrs: Entity['attrs']) => [attrs.tipo1, attrs.tipo2].filter((type): type is string => typeof type === 'string');
  const list = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);
  const distinct = (values: readonly string[]) => [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  // Tipos
  const typeNames = distinct(entities.flatMap((entity) => typesOf(entity.attrs)));
  for (const type of typeNames) push({ id: `tipo-${slug(type)}`, name: `Tipo ${type}`, category: 'Tipo', level: 1 }, where((attrs) => typesOf(attrs).includes(type)));
  push({ id: 'un-solo-tipo', name: 'Tienen un solo tipo', category: 'Tipo', level: 1 }, where((attrs) => typesOf(attrs).length === 1));
  const pairs = distinct(entities.map((entity) => typesOf(entity.attrs)).filter((pair) => pair.length === 2).map((pair) => [...pair].sort((a, b) => (a < b ? -1 : 1)).join('|')));
  for (const pair of pairs) {
    const [first, second] = pair.split('|');
    const members = where((attrs) => typesOf(attrs).includes(first) && typesOf(attrs).includes(second));
    if (members.length >= MIN_TYPE_PAIR) push({ id: `tipos-${slug(first)}-${slug(second)}`, name: `Tipos ${first} y ${second}`, category: 'Dos tipos', level: 2 }, members);
  }

  // Doble debilidad: los dos tipos reciben el doble
  const byName = new Map(types.map((type) => [type.names.find((entry) => entry.language.name === 'es')?.name ?? type.name, type]));
  for (const type of typeNames) {
    const attack = byName.get(type);
    if (attack === undefined) throw new Error(`Falta el tipo ${type}`);
    push(
      { id: `debilidad-${slug(type)}`, name: `Doble debilidad (×4) al tipo ${type}`, category: 'Debilidad', level: 3 },
      where((attrs) => damageFrom(attack.name, typesOf(attrs).map((name) => byName.get(name)!)) === 4),
    );
  }

  // Generación, color y forma del cuerpo
  for (const generation of distinct(entities.map((entity) => String(entity.attrs.generacion)))) {
    push({ id: `generacion-${generation}`, name: `${generation}.ª generación`, category: 'Generación', level: 1 }, where((attrs) => String(attrs.generacion) === generation));
  }
  for (const color of distinct(entities.flatMap((entity) => list(entity.attrs.colores)))) {
    push({ id: `color-${slug(color)}`, name: `Color ${color.toLowerCase()} en la Pokédex`, category: 'Color', level: 1 }, where((attrs) => list(attrs.colores).includes(color)));
  }
  for (const [shape, name] of Object.entries(SHAPES)) {
    push({ id: `forma-${shape}`, name, category: 'Cuerpo en la Pokédex', level: 2 }, speciesWhere((entry) => entry.shape.name === shape));
  }

  // Rareza
  const mythical = speciesWhere((entry) => entry.is_mythical);
  const beasts = curated.filter((group) => group.id === 'ultraentes' || group.id === 'paradojas').flatMap((group) => group.members ?? []);
  push({ id: 'legendarios', name: 'Legendarios', category: 'Rareza', level: 1 }, speciesWhere((entry) => entry.is_legendary), [...mythical, ...beasts]);
  push({ id: 'singulares', name: 'Singulares', category: 'Rareza', level: 1 }, mythical);
  push({ id: 'bebes', name: 'Pokémon bebé', category: 'Rareza', level: 1 }, speciesWhere((entry) => entry.is_baby));

  // Evolución (siempre desde el que evoluciona, nunca desde el resultado)
  const evolution = (groupId: string, name: string, groupLevel: number, selection: Selection) =>
    push({ id: groupId, name, category: 'Evolución', level: groupLevel }, selection.members, selection.doubtful);
  const single = chains.filter((chain) => chain.evolves_to.length === 0).map((chain) => chain.species.name);
  // Farfetch’d, Corsola, Qwilfish y Basculin evolucionan solo en otra forma: la de siempre no evoluciona, pero es discutible.
  const onlyRegional = chains.filter((chain) => chain.evolves_to.length > 0 && chain.evolves_to.every((next) => next.evolution_details.every(isRegionalDetail))).map((chain) => chain.species.name);
  evolution('sin-evolucion', 'No evolucionan ni vienen de otro', 1, { members: single, doubtful: onlyRegional });
  push({ id: 'tercera-etapa', name: 'Tercera etapa de su línea evolutiva', category: 'Evolución', level: 1 }, where((attrs) => attrs.etapa === 3));
  evolution('evolucionan-con-piedra', 'Evolucionan con una piedra', 1, evolvesWhen(chains, (detail) => STONE_ITEMS.has(detail.item?.name ?? '')));
  for (const [item, label] of STONES) evolution(`evolucionan-con-${slug(label)}`, `Evolucionan con ${label}`, 2, evolvesWhen(chains, (detail) => detail.item?.name === item));
  evolution('evolucionan-por-intercambio', 'Evolucionan por intercambio', 2, evolvesWhen(chains, (detail) => detail.trigger.name === 'trade'));
  evolution('evolucionan-por-amistad', 'Evolucionan por amistad', 2, evolvesWhen(chains, (detail) => Boolean(detail.min_happiness) || Boolean(detail.min_affection)));
  evolution('evolucionan-de-noche', 'Tienen una evolución que exige que sea de noche', 3, onlyAt(chains, 'night'));
  evolution('evolucionan-de-dia', 'Tienen una evolución que exige que sea de día', 3, onlyAt(chains, 'day'));
  const byMove = evolvesWhen(chains, (detail) => detail.trigger.name === 'level-up' && (Boolean(detail.known_move) || Boolean(detail.known_move_type)));
  const byUse = evolvesWhen(chains, (detail) => ['use-move', 'agile-style-move', 'strong-style-move'].includes(detail.trigger.name));
  evolution('evolucionan-con-un-movimiento', 'Evolucionan al conocer un movimiento', 3, { members: byMove.members, doubtful: [...byMove.doubtful, ...byUse.members, ...byUse.doubtful] });
  evolution('evolucion-ramificada', 'Pueden evolucionar a más de un Pokémon', 2, branches(chains));

  // Formas alternativas
  const withForm = (test: (pokemon: string) => boolean) => speciesWhere((entry) => entry.varieties.some((variety) => test(variety.pokemon.name)));
  // Al revelarse, cada integrante muestra la forma que nombra el grupo (`images`). Falta la imagen de alguien: error, salvo en Gigamax.
  const formGroup = (group: { id: string; name: string; level: number }, test: (pokemon: string) => boolean) => {
    const members = withForm(test);
    const images = formImages(members, forms.statForms, entities, test);
    const lacking = members.filter((name) => !(name in images));
    if (forms.statForms.length > 0 && lacking.length > 0) throw new Error(`${group.id}: falta la imagen de la forma de ${lacking.join(', ')} en stat-forms.json`);
    push({ ...group, category: 'Formas' }, members, [], images);
  };
  formGroup({ id: 'megaevolucion', name: 'Pueden megaevolucionar', level: 1 }, (name) => /-mega(-|$)/.test(name));
  const gigamaxMembers = withForm((name) => /-gmax$/.test(name));
  push({ id: 'gigamax', name: 'Tienen forma Gigamax', category: 'Formas', level: 1 }, gigamaxMembers, [], forms.gigamax);
  formGroup({ id: 'forma-regional', name: 'Tienen una forma regional', level: 1 }, (name) => REGIONS.some(([region]) => isRegionalForm(name, region)));
  for (const [region, label] of REGIONS) formGroup({ id: `forma-de-${region}`, name: `Tienen forma de ${label}`, level: 2 }, (name) => isRegionalForm(name, region));

  // Género
  push({ id: 'sin-genero', name: 'No tienen género', category: 'Género', level: 2 }, speciesWhere((entry) => entry.gender_rate === -1));
  push({ id: 'siempre-macho', name: 'Siempre son macho', category: 'Género', level: 3 }, speciesWhere((entry) => entry.gender_rate === 0));
  push({ id: 'siempre-hembra', name: 'Siempre son hembra', category: 'Género', level: 3 }, speciesWhere((entry) => entry.gender_rate === 8));

  // Medidas y estadísticas base
  const measure = (groupId: string, name: string, groupLevel: number, category: string, test: (value: number) => boolean, key: string) =>
    push({ id: groupId, name, category, level: groupLevel }, where((attrs) => typeof attrs[key] === 'number' && test(attrs[key])));
  measure('muy-pesados', 'Pesan 300 kg o más', 2, 'Tamaño', (value) => value >= 300, 'peso');
  measure('muy-livianos', 'Pesan 1 kg o menos', 2, 'Tamaño', (value) => value <= 1, 'peso');
  measure('gigantes', 'Miden 3 m o más', 2, 'Tamaño', (value) => value >= 3, 'altura');
  measure('diminutos', 'Miden 20 cm o menos', 2, 'Tamaño', (value) => value <= 0.2, 'altura');
  measure('ps-130', '130 PS base o más', 3, 'Estadísticas', (value) => value >= 130, 'ps');
  measure('ataque-130', '130 de Ataque base o más', 3, 'Estadísticas', (value) => value >= 130, 'ataque');
  measure('defensa-130', '130 de Defensa base o más', 3, 'Estadísticas', (value) => value >= 130, 'defensa');
  measure('velocidad-120', '120 de Velocidad base o más', 3, 'Estadísticas', (value) => value >= 120, 'velocidad');
  measure('suman-600', 'Sus estadísticas base suman 600', 3, 'Estadísticas', (value) => value === 600, 'totalEstadisticas');

  // El nombre, como se escribe en el sitio
  push({ id: 'nombre-corto', name: 'Su nombre tiene cuatro letras o menos', category: 'Nombre', level: 3 }, where((_, entity) => letters(entity.name.es).length <= 4));
  push({ id: 'nombre-capicua', name: 'Su nombre empieza y termina con la misma letra', category: 'Nombre', level: 3 }, where((_, entity) => letters(entity.name.es)[0] === letters(entity.name.es).at(-1)));
  push({ id: 'nombre-con-guion', name: 'Su nombre lleva un guion', category: 'Nombre', level: 3 }, where((_, entity) => entity.name.es.includes('-')));

  // Curados a mano
  for (const group of curated) push({ ...group }, [...(group.members ?? []), ...(group.lines ?? []).flatMap((name) => lineOf(chains, name))], group.doubtful);

  const repeated = groups.map((group) => group.id).filter((groupId, index, all) => all.indexOf(groupId) !== index);
  if (repeated.length > 0) throw new Error(`Ids de grupo repetidos: ${repeated.join(', ')}`);
  return groups;
}

/** Los que tienen una evolución que exige ese momento del día. Si la misma evolución también se logra a otra hora, dudosos. */
export function onlyAt(chains: readonly GroupChainLink[], time: 'day' | 'night'): Selection {
  const members = new Set<string>();
  const doubtful = new Set<string>();
  const walk = (link: GroupChainLink) => {
    for (const next of link.evolves_to) {
      const base = next.evolution_details.filter((detail) => !isRegionalDetail(detail));
      // Ursaring evoluciona con luna llena: es de noche, pero no es la misma condición, así que queda como dudoso.
      const matching = next.evolution_details.filter((detail) => detail.time_of_day === time || (time === 'night' && detail.time_of_day === 'full-moon'));
      if (matching.length > 0) (base.length > 0 && base.every((detail) => detail.time_of_day === time) ? members : doubtful).add(link.species.name);
      walk(next);
    }
  };
  chains.forEach(walk);
  return { members: [...members], doubtful: [...doubtful].filter((name) => !members.has(name)) };
}
