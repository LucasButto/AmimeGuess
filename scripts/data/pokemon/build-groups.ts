// npm run data:pokemon-groups
//
// Genera data/pokemon/groups.json: los grupos de Conexiones, Impostor y Venn. Sale de
// data/pokemon/entities.json, de lo curado en data/pokemon/source/groups.json y de las especies, las cadenas evolutivas y
// los tipos de PokéAPI, que ya están en .cache/ desde `npm run data:pokemon` (si falta algo, se pide una sola vez). No
// toca ningún otro archivo, no baja imágenes y es determinista: dos corridas dan el mismo archivo. Los grupos de formas llevan
// `images` (de cada integrante, la imagen de la forma que nombra el grupo): salen de stat-forms.json y de gigamax.json
// (`npm run data:pokemon-gigamax`, que se corre antes).

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Entity } from '../../../src/engine/types.ts';
import { API_BASE, ROOT, getJson, mapPool } from './api.ts';
import { buildGroups, curatedGroupSchema, groupChainSchema, groupSchema, groupSpeciesSchema, groupTypeSchema } from './groups.ts';

const TASKS = 16;
const TYPES = 18;
const DATA = path.join(ROOT, 'data', 'pokemon');

const read = async (file: string): Promise<unknown> => JSON.parse(await readFile(path.join(DATA, file), 'utf8'));

const entities = (await read('entities.json')) as Entity[];
const curated = z.array(curatedGroupSchema).parse(await read('source/groups.json'));
// Las imágenes de las formas: las megas y regionales ya están en stat-forms.json; las Gigamax las baja `npm run data:pokemon-gigamax`.
const forms = { statForms: (await read('stat-forms.json')) as Entity[], gigamax: z.record(z.string(), z.string()).parse(await read('gigamax.json')) };
const species = await mapPool(entities, TASKS, (entity) => getJson(`${API_BASE}/pokemon-species/${entity.attrs.numero}/`, groupSpeciesSchema));
const chainUrls = [...new Set(species.map((entry) => entry.evolution_chain.url))];
const chains = (await mapPool(chainUrls, TASKS, (url) => getJson(url, groupChainSchema))).map((entry) => entry.chain);
const types = await mapPool(Array.from({ length: TYPES }, (_, index) => index + 1), TASKS, (id) => getJson(`${API_BASE}/type/${id}/`, groupTypeSchema));

const groups = z.array(groupSchema).parse(buildGroups({ entities, species, chains, types, curated, forms }));
// Un grupo por línea: el archivo queda chico y un cambio se lee bien en el diff.
await writeFile(path.join(DATA, 'groups.json'), `[\n${groups.map((group) => JSON.stringify(group)).join(',\n')}\n]\n`);

const byLevel = [1, 2, 3].map((level) => `${groups.filter((group) => group.level === level).length} de nivel ${level}`).join(', ');
console.log(`Grupos: ${groups.length} (${byLevel}). Sin revisar: ${groups.filter((group) => !group.verified).length}.`);
