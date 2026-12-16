// npm run data:pokemon-gigamax
//
// Baja el arte oficial de las formas Gigamax de PokéAPI (variantes `-gmax` de cada especie) y lo guarda en
// public/img/pokemon/gigamax/<variante>-256.webp y -512.webp, y escribe data/pokemon/gigamax.json: de cada especie con forma
// Gigamax, la imagen que usa el grupo "Tienen forma Gigamax" al revelarse. No toca `stat-forms.json` (alimenta a Fusión: sumarle
// las Gigamax cambiaría esos retos) ni ninguna otra especie. Si una especie tiene dos Gigamax (Urshifu, Toxtricity), va la
// primera que lista PokéAPI. Las que no tengan arte oficial se listan al final y no entran al archivo: el grupo las muestra con
// su imagen de siempre hasta que el usuario aporte esa imagen.
//
// Se corre antes de `npm run data:pokemon-groups`, que lee el archivo. Las respuestas quedan en .cache/ (SPEC 7, "Reglas de uso").

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Entity } from '../../../src/engine/types.ts';
import { API_BASE, ROOT, getFile, getJson, mapPool } from './api.ts';
import { groupSpeciesSchema } from './groups.ts';
import { renderImage } from './images.ts';

const TASKS = 16;
const GMAX = /-gmax$/;
const DIRECTORY = path.join(ROOT, 'public', 'img', 'pokemon', 'gigamax');

const gmaxSchema = z.object({
  name: z.string(),
  sprites: z.object({ other: z.object({ 'official-artwork': z.object({ front_default: z.string().nullable() }).optional() }).optional() }),
});

const entities: Entity[] = JSON.parse(await readFile(path.join(ROOT, 'data', 'pokemon', 'entities.json'), 'utf8'));
const species = await mapPool(entities, TASKS, (entity) => getJson(`${API_BASE}/pokemon-species/${entity.attrs.numero}/`, groupSpeciesSchema));
const wanted = species.flatMap((entry) => {
  const variety = entry.varieties.find((candidate) => GMAX.test(candidate.pokemon.name));
  return variety ? [{ entity: entry.name, pokemon: variety.pokemon.name, url: variety.pokemon.url }] : [];
});

const known = new Set(entities.map((entity) => entity.id));
const unknown = wanted.filter((entry) => !known.has(entry.entity));
if (unknown.length > 0) throw new Error(`Especies sin entidad: ${unknown.map((entry) => entry.entity).join(', ')}`);

const missing: string[] = [];
const images: Record<string, string> = {};
await mapPool(wanted, 4, async (entry) => {
  const data = await getJson(entry.url, gmaxSchema);
  const artwork = data.sprites.other?.['official-artwork']?.front_default;
  if (!artwork) {
    missing.push(entry.pokemon);
    return;
  }
  await renderImage(entry.pokemon, await getFile(artwork, `gigamax/${entry.pokemon}.png`), DIRECTORY);
  images[entry.entity] = `pokemon/gigamax/${entry.pokemon}`;
});

const sorted = Object.fromEntries(Object.entries(images).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
await writeFile(path.join(ROOT, 'data', 'pokemon', 'gigamax.json'), `${JSON.stringify(sorted, null, 2)}\n`);

console.log(`Formas Gigamax: ${wanted.length} especies, ${Object.keys(sorted).length} con imagen.`);
if (missing.length > 0) console.log(`Sin arte oficial en PokéAPI (hay que pedírselas al usuario): ${missing.sort().join(', ')}`);
