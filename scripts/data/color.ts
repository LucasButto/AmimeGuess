// Script del modo Color (SPEC "Modo Color", sesión 35): para cada parte curada en data/<franquicia>/source/color.json
// arma la máscara y el color correcto desde la imagen de 512 px de la entidad, y escribe data/<franquicia>/color.json
// y public/img/<franquicia>/color/<id>.png. Es genérico: lo propio de cada franquicia está en color/config.ts.
//
//   npm run data:color -- <franquicia>                       genera lo curado
//   npm run data:color -- <franquicia> --propose             agrega una propuesta por cada entidad que falte
//   npm run data:color -- <franquicia> --propose --dry-run   mide las propuestas sin escribir ningún archivo
//   npm run data:color -- <franquicia> --review              además guarda las hojas de revisión

import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { FRANCHISES, RULES, type FranchiseColorConfig } from './color/config.ts';
import { encodeMask } from './color/png.ts';
import { contactSheet, detailSheet, type SheetItem } from './color/review.ts';
import { evaluatePart, propose } from './color/rules.ts';
import { colorPartFileSchema, colorSourceFileSchema, type ColorPart, type ColorSource } from './color/schemas.ts';
import { analyze, dilate, type Analysis, type RgbaImage } from './color/segment.ts';

export const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

interface Entity {
  readonly id: string;
  readonly name: string | { readonly es: string };
  readonly image?: string;
}

const entityName = (entity: Entity) => (typeof entity.name === 'string' ? entity.name : entity.name.es);

/** Texto de parte a id: sin artículo, sin tildes, en kebab. "el cuerpo" → "cuerpo". */
export function partSlug(part: string): string {
  return part
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/^(el|la|los|las|su|sus)\s+/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function imagePath(root: string, entity: Entity): string | null {
  return entity.image ? path.join(root, 'public', 'img', `${entity.image}-512.webp`) : null;
}

/** La imagen de 512 px como RGBA en un lienzo cuadrado de 512 (lo que sobre queda transparente). */
export async function loadImage(file: string): Promise<RgbaImage> {
  const { data, info } = await sharp(file)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
}

/** Cuánto se agranda el dibujo del usuario (`limit`), en píxeles: sus trazos son a mano alzada. */
const LIMIT_GROW = 5;

/** El dibujo del usuario de una parte (`limit: true`): 1 donde la parte puede estar, agrandado `LIMIT_GROW` píxeles. */
export async function loadLimit(file: string): Promise<Uint8Array> {
  const { data, info } = await sharp(file).resize(512, 512, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const mask = new Uint8Array(info.width * info.height);
  for (let index = 0; index < mask.length; index++) mask[index] = data[index] > 127 ? 1 : 0;
  return dilate(mask, info.width, info.height, LIMIT_GROW);
}

/** Diferencia de gris entre dos capas de una marca (ver `loadMark`). */
const MARK_LAYER_STEP = 20;

/**
 * Una marca del usuario (`add` o `remove`): 512 × 512, 0 donde no marcó y el número de capa donde sí. Sin agrandar: el parche
 * que cubre la corrige. Cada pasada de correcciones puede ir en una capa propia del mismo archivo (gris 255 la primera, 235 la
 * segunda, 215 la tercera...): las capas votan por separado (`votePatches`), así una marca nueva que toca una vieja no le
 * cambia el voto. Un archivo de un solo gris 255 es una sola capa, como siempre.
 */
export async function loadMark(file: string): Promise<Uint8Array> {
  const { data, info } = await sharp(file).resize(512, 512, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const mask = new Uint8Array(info.width * info.height);
  for (let index = 0; index < mask.length; index++) mask[index] = data[index] > 127 ? 1 + Math.round((255 - data[index]) / MARK_LAYER_STEP) : 0;
  return mask;
}

/** Las marcas de una entrada (`add`, `remove`) y los archivos que faltan. */
export async function loadMarks(
  root: string,
  franchise: string,
  entry: { readonly id: string; readonly add?: true; readonly remove?: true },
): Promise<{ add?: Uint8Array; remove?: Uint8Array; missing: string[] }> {
  const folder = path.join(root, 'data', franchise, 'source', 'color-marks');
  const missing: string[] = [];
  const result: { add?: Uint8Array; remove?: Uint8Array; missing: string[] } = { missing };
  for (const kind of ['add', 'remove'] as const) {
    if (!entry[kind]) continue;
    const file = path.join(folder, `${entry.id}-${kind}.png`);
    if (existsSync(file)) result[kind] = await loadMark(file);
    else missing.push(path.relative(root, file));
  }
  return result;
}

/** Formatos de la imagen propia del modo Color, en orden de preferencia. */
const BASE_EXTENSIONS = ['svg', 'png', 'webp'] as const;

/**
 * Imagen propia del modo Color: `data/<franquicia>/source/color-base/<nombre>.<svg|png|webp>`, cuando la de la entidad no
 * sirve para pintar (el humo de Torkoal tapa el cuerpo). El nombre es el id de la parte (una forma distinta, como las de
 * Lycanroc) o, si no hay una para la parte, el de la entidad. Escribe su versión de 512 px en
 * public/img/<franquicia>/color-base/ y devuelve esa ruta y la pública; `null` si no hay ninguna.
 */
export async function colorBaseImage(root: string, franchise: string, names: readonly string[]): Promise<{ file: string; url: string } | null> {
  for (const name of names) {
    for (const extension of BASE_EXTENSIONS) {
      const source = path.join(root, 'data', franchise, 'source', 'color-base', `${name}.${extension}`);
      if (!existsSync(source)) continue;
      const file = path.join(root, 'public', 'img', franchise, 'color-base', `${name}-512.webp`);
      const buffer = await sharp(source, { density: 300 })
        .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 90, alphaQuality: 100, effort: 4, smartSubsample: true })
        .toBuffer();
      await writeIfChanged(file, buffer);
      return { file, url: `/img/${franchise}/color-base/${name}-512.webp` };
    }
  }
  return null;
}

/** Escribe el archivo solo si cambió: una segunda corrida no toca nada. */
async function writeIfChanged(file: string, data: Buffer | string): Promise<void> {
  const buffer = typeof data === 'string' ? Buffer.from(data) : data;
  try {
    if ((await readFile(file)).equals(buffer)) return;
  } catch {
    // No existe todavía.
  }
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buffer);
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Problemas de la fuente que no dependen de la imagen: ids repetidos, entidades que no existen, id mal formado. */
export function checkSource(source: readonly ColorSource[], entities: ReadonlyMap<string, Entity>): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const entry of source) {
    if (ids.has(entry.id)) problems.push(`${entry.id}: id repetido`);
    ids.add(entry.id);
    if (!entities.has(entry.entity)) problems.push(`${entry.id}: la entidad ${entry.entity} no existe`);
    if (!entry.id.startsWith(`${entry.entity}-`)) problems.push(`${entry.id}: el id tiene que empezar con "${entry.entity}-"`);
  }
  return problems;
}

/** Analiza una imagen una sola vez por combinación de parámetros y mide cuánto tarda. */
function analyzer() {
  const cache = new Map<string, Analysis>();
  const timings: number[] = [];
  return {
    timings,
    async get(file: string, k?: number, hue?: number, fine?: boolean | 'strict'): Promise<Analysis> {
      const key = `${file}|${k ?? ''}|${hue ?? ''}|${fine === 'strict' ? 's' : fine ? 'f' : ''}`;
      const cached = cache.get(key);
      if (cached) return cached;
      const start = performance.now();
      const analysis = analyze(await loadImage(file), { k, hue, fine });
      timings.push(performance.now() - start);
      cache.set(key, analysis);
      return analysis;
    },
    clear() {
      cache.clear();
    },
  };
}

interface ProposalResult {
  readonly added: ColorSource[];
  readonly failed: { entity: string; reason: string }[];
  readonly considered: number;
}

async function proposeMissing(
  root: string,
  entities: readonly Entity[],
  source: readonly ColorSource[],
  config: FranchiseColorConfig,
  images: ReturnType<typeof analyzer>,
): Promise<ProposalResult> {
  const covered = new Set(source.map((entry) => entry.entity));
  const added: ColorSource[] = [];
  const failed: { entity: string; reason: string }[] = [];
  let considered = 0;
  for (const entity of entities) {
    if (covered.has(entity.id)) continue;
    const file = imagePath(root, entity);
    if (file === null || !existsSync(file)) continue;
    considered++;
    const analysis = await images.get(file);
    images.clear();
    const proposal = propose(analysis, { excludeSkin: config.excludeSkin });
    if (proposal === null) {
      failed.push({ entity: entity.id, reason: 'ninguna zona cumple las reglas' });
      continue;
    }
    const check = evaluatePart(analysis, [proposal.seed], { excludeSkin: config.excludeSkin });
    if (!check.ok) {
      failed.push({ entity: entity.id, reason: check.problems.join('; ') });
      continue;
    }
    added.push({
      id: `${entity.id}-${partSlug(config.defaultPart)}`,
      entity: entity.id,
      part: config.defaultPart,
      seeds: [proposal.seed],
      verified: false,
    });
  }
  return { added, failed, considered };
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2).replace('.', ',')} MB`;

async function folderBytes(directory: string): Promise<number> {
  if (!existsSync(directory)) return 0;
  let total = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    total += entry.isDirectory() ? await folderBytes(full) : (await stat(full)).size;
  }
  return total;
}

/** Corre el script sobre el repositorio en `root` con los argumentos de la línea de comandos. */
export async function run(root: string, args: readonly string[], log: (line: string) => void = console.log): Promise<void> {
  const [franchise, ...flags] = args;
  const config = franchise ? FRANCHISES[franchise] : undefined;
  if (!franchise || !config) {
    throw new Error(`Uso: npm run data:color -- <${Object.keys(FRANCHISES).join('|')}> [--propose [--dry-run]] [--review]`);
  }
  const unknown = flags.filter((flag) => !['--propose', '--dry-run', '--review'].includes(flag));
  if (unknown.length > 0) throw new Error(`Opciones desconocidas: ${unknown.join(' ')}`);
  const proposeFlag = flags.includes('--propose');
  const dryRun = flags.includes('--dry-run');
  const reviewFlag = flags.includes('--review');
  if (dryRun && !proposeFlag) throw new Error('--dry-run va con --propose');

  const entities: Entity[] = JSON.parse(await readFile(path.join(root, 'data', franchise, 'entities.json'), 'utf8'));
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const sourceFile = path.join(root, 'data', franchise, 'source', 'color.json');
  let source: ColorSource[] = existsSync(sourceFile) ? colorSourceFileSchema.parse(JSON.parse(await readFile(sourceFile, 'utf8'))) : [];

  const sourceProblems = checkSource(source, byId);
  if (sourceProblems.length > 0) throw new Error(`Fuente inválida:\n  ${sourceProblems.join('\n  ')}`);

  const images = analyzer();
  const started = performance.now();

  if (proposeFlag) {
    const { added, failed, considered } = await proposeMissing(root, entities, source, config, images);
    const share = considered === 0 ? 0 : added.length / considered;
    log(`Propuestas: ${added.length} válidas de ${considered} entidades sin parte (${(share * 100).toFixed(1).replace('.', ',')} %).`);
    if (failed.length > 0) {
      log(`Sin propuesta válida (${failed.length}):`);
      for (const { entity, reason } of failed) log(`  ${entity}: ${reason}`);
    }
    const average = images.timings.reduce((sum, value) => sum + value, 0) / Math.max(1, images.timings.length);
    log(`Tiempo por imagen: ${Math.round(average)} ms de promedio (${images.timings.length} imágenes).`);
    if (dryRun) {
      log('--dry-run: no se escribió ningún archivo.');
      return;
    }
    source = [...source, ...added];
    await writeIfChanged(sourceFile, json(source));
  }

  // Generación de lo curado.
  const maskDir = path.join(root, 'public', 'img', franchise, 'color');
  const parts: ColorPart[] = [];
  const failures: string[] = [];
  const sheetItems: SheetItem[] = [];
  const details: { item: SheetItem; chosen: readonly number[] }[] = [];
  let largestMask = 0;
  for (const entry of source) {
    const entity = byId.get(entry.entity)!;
    const base = await colorBaseImage(root, franchise, [entry.id, entity.id]);
    const file = base?.file ?? imagePath(root, entity);
    if (file === null || !existsSync(file)) {
      failures.push(`${entry.id}: la entidad no tiene imagen de 512 px`);
      continue;
    }
    const analysis = await images.get(file, entry.k, entry.hue, entry.fine);
    // Con más de una parte, una puede ser gris o pálida: la de color ya es otra de sus preguntas. Con el color fijado a mano
    // (`answer`), la parte la eligió el usuario.
    const allowGray = entry.answer !== undefined || entry.gray === true || source.filter((other) => other.entity === entry.entity).length > 1;
    const limitFile = path.join(root, 'data', franchise, 'source', 'color-limit', `${entry.id}.png`);
    if (entry.limit && !existsSync(limitFile)) {
      failures.push(`${entry.id}: falta el dibujo ${path.relative(root, limitFile)}`);
      continue;
    }
    const limit = entry.limit ? await loadLimit(limitFile) : undefined;
    const marks = await loadMarks(root, franchise, entry);
    if (marks.missing.length > 0) {
      failures.push(`${entry.id}: faltan las marcas ${marks.missing.join(', ')}`);
      continue;
    }
    const result = evaluatePart(analysis, entry.seeds, { excludeSkin: config.excludeSkin, allowGray, tinySpots: entry.spots, cut: entry.cut, fill: entry.fill, minLightness: entry.minLightness, maxLightness: entry.maxLightness, minChroma: entry.minChroma, maxChroma: entry.maxChroma, small: entry.small, open: entry.open, flood: entry.flood, erase: entry.erase, drop: entry.drop, peel: entry.peel, wand: entry.wand, minPiece: entry.minPiece, limit, add: marks.add, remove: marks.remove, exact: entry.exact, loose: entry.loose, tone: entry.tone, literal: entry.literal, keepMarks: entry.keepMarks, contain: entry.contain, lines: entry.lines, linesGrow: entry.linesGrow, tight: entry.tight, thinLines: entry.thinLines, keepOut: entry.keepOut }, entry.exclude);
    const problems = result.ok ? [] : [...result.problems];
    let maskBytes: Buffer | null = null;
    if (result.ok) {
      maskBytes = encodeMask(result.mask, analysis.width, analysis.height);
      largestMask = Math.max(largestMask, maskBytes.length);
      if (maskBytes.length > RULES.maxMaskBytes) problems.push(`la máscara pesa ${kb(maskBytes.length)} (máximo ${kb(RULES.maxMaskBytes)})`);
    }
    if (problems.length > 0) failures.push(`${entry.id}: ${problems.join('; ')}`);
    else if (result.ok && maskBytes) {
      await writeIfChanged(path.join(maskDir, `${entry.id}.png`), maskBytes);
      parts.push({
        id: entry.id,
        entity: entry.entity,
        part: entry.part,
        answer: entry.answer ?? result.answer,
        mask: `/img/${franchise}/color/${entry.id}.png`,
        ...(base ? { image: base.url } : {}),
        area: Math.round(result.area * 10000) / 10000,
      });
    }
    if (reviewFlag) {
      const item: SheetItem = {
        id: entry.id,
        name: entityName(entity),
        part: entry.part,
        answer: result.ok ? result.answer : null,
        mask: result.ok ? result.mask : null,
        problems,
        analysis,
      };
      sheetItems.push(item);
      if (entry.review) details.push({ item, chosen: result.ok ? result.regions : [] });
    }
    images.clear();
  }

  // Máscaras que ya no corresponden a ninguna parte.
  const keep = new Set(parts.map((part) => `${part.id}.png`));
  if (existsSync(maskDir)) {
    for (const name of await readdir(maskDir)) if (name.endsWith('.png') && !keep.has(name)) await rm(path.join(maskDir, name));
  }
  await writeIfChanged(path.join(root, 'data', franchise, 'color.json'), json(colorPartFileSchema.parse(parts)));

  log(`Partes válidas: ${parts.length} de ${source.length}.`);
  if (failures.length > 0) {
    log(`Partes rechazadas (${failures.length}):`);
    for (const failure of failures) log(`  ${failure}`);
  }
  const withPart = new Set(parts.map((part) => part.entity));
  const orphans = [...new Set(source.map((entry) => entry.entity))].filter((entity) => !withPart.has(entity));
  if (orphans.length > 0) log(`Entidades sin ninguna parte válida (${orphans.length}): ${orphans.join(', ')}`);

  const bytes = await folderBytes(maskDir);
  const withImage = entities.filter((entity) => {
    const file = imagePath(root, entity);
    return file !== null && existsSync(file);
  }).length;
  const perMask = parts.length === 0 ? 0 : bytes / parts.length;
  log(
    `Máscaras: ${mb(bytes)} en total, ${kb(perMask)} de promedio, la más pesada ${kb(largestMask)}. ` +
      `Proyección para las ${withImage} entidades con imagen: ${mb(perMask * withImage)}.`,
  );
  log(`public/img en total: ${mb(await folderBytes(path.join(root, 'public', 'img')))} (tope de la SPEC: 250 MB).`);
  const average = images.timings.reduce((sum, value) => sum + value, 0) / Math.max(1, images.timings.length);
  log(`Tiempo por imagen: ${Math.round(average)} ms de promedio; total ${((performance.now() - started) / 1000).toFixed(1)} s.`);

  if (reviewFlag) {
    const out = path.join(root, '.screenshots', 'color', franchise);
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    for (let start = 0; start < sheetItems.length; start += 25) {
      const page = Math.floor(start / 25) + 1;
      const pages = Math.ceil(sheetItems.length / 25);
      const sheet = await contactSheet(sheetItems.slice(start, start + 25), `${franchise} · hoja ${page} de ${pages}`);
      await writeFile(path.join(out, `hoja-${String(page).padStart(2, '0')}.png`), sheet);
    }
    for (const { item, chosen } of details) await writeFile(path.join(out, `detalle-${item.id}.png`), await detailSheet(item, chosen));
    log(`Hojas de revisión en ${path.relative(root, out)}: ${Math.ceil(sheetItems.length / 25)} de contacto y ${details.length} de detalle.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(ROOT, process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
