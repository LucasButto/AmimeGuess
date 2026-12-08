// Reglas del modo Color (SPEC "Modo Color"): qué zona puede ser una parte, la validación de una parte curada y la
// propuesta automática de la parte de un personaje.

import { DARK, PURE_BLACK, RULES, SKIN } from './config.ts';
import { acrossLines, closeEdges } from './edges.ts';
import { chroma, hue, rgbToHex, rgbToOklab, type Lab } from './oklab.ts';
import { buildMask, components, coreMask, dilate, dominantColor, interiorSeed, median, open, regionAtSeed, removePieces, seedPixel, stopAtLines, type Analysis, type Region } from './segment.ts';

export interface RuleOptions {
  /** Si es true, una zona con tono de piel no cuenta como parte de color ni se propone. */
  readonly excludeSkin: boolean;
  /**
   * Acepta una parte gris o pálida aunque el personaje tenga otra de color: cuando esa otra ya es una de sus partes
   * (el cuerpo de Hitmonchan, además de los guantes). Sin esto, lo gris solo vale si no hay ninguna parte de color.
   */
  readonly allowGray?: boolean;
  /** Suma también las manchitas de pocos píxeles del color elegido (`spots: true` en la fuente). */
  readonly tinySpots?: boolean;
  /** Círculos `[x, y, radio]` (de 0 a 1) donde sale de la máscara lo que no es del color de la zona: ojos y bocas. */
  readonly cut?: readonly (readonly [number, number, number] | readonly [number, number, number, number])[];
  /** Brillo OKLab mínimo de la parte (`minLightness` en la fuente): lo más oscuro sale de la máscara. */
  readonly minLightness?: number;
  /** Brillo OKLab máximo de la parte (`maxLightness` en la fuente): lo más claro sale de la máscara. */
  readonly maxLightness?: number;
  /** Croma OKLab mínimo de la parte (`minChroma` en la fuente): lo gris neutro sale de la máscara. */
  readonly minChroma?: number;
  /** Croma OKLab máximo de la parte (`maxChroma` en la fuente): lo más saturado que toca la zona sale (la llama pegada a la mano de Chimchar). */
  readonly maxChroma?: number;
  /** Acepta partes chicas, desde `RULES.minSmallArea` (`small: true` en la fuente). */
  readonly small?: boolean;
  /** Apertura en píxeles (`open` en la fuente): lo más fino que `2 × open + 1` sale de la parte. */
  readonly open?: number;
  /** Puntos de relleno por región cerrada por contornos (`flood` en la fuente). */
  readonly flood?: readonly (readonly [number, number])[];
  /** Círculos `[x, y, radio, distancia?]` donde entra lo no oscuro cercano al color de la zona (`fill` en la fuente). */
  readonly fill?: readonly (readonly [number, number, number] | readonly [number, number, number, number])[];
  /**
   * Dibujo del usuario (`limit: true` en la fuente): 1 donde la parte puede estar. Lo que cae afuera sale de la máscara, sin
   * importar el color; adentro manda el color, así que el borde sigue la imagen y no el dibujo.
   */
  readonly limit?: Uint8Array;
  /** Puntos `[x, y]` (`drop` en la fuente): sale de la máscara la mancha entera de la imagen que está bajo cada punto, con su forma. */
  readonly drop?: readonly (readonly [number, number])[];
  /** Varita que saca al final (`peel` en la fuente): `[x, y, tolerancia?]`; como `erase`, pero después de las marcas del usuario. */
  readonly peel?: readonly (readonly [number, number] | readonly [number, number, number])[];
  /** Marca del usuario (`add` en la fuente): 1 donde tiene que estar pintado. Cada mancha de la imagen que la marca cubre entra entera. */
  readonly add?: Uint8Array;
  /** Marca del usuario (`remove` en la fuente): 1 donde no tiene que estar pintado. Cada mancha que cubre sale entera. */
  readonly remove?: Uint8Array;
  /** `exact` en la fuente: la máscara es solo lo que suma `add`, sin lo que eligió el color. */
  readonly exact?: boolean;
  /** `loose` en la fuente: las marcas son trazos flojos que encierran también lo de alrededor; solo entran (o salen) las manchas que quedan casi enteras adentro. */
  readonly loose?: boolean;
  /**
   * `tone` en la fuente: las marcas `add` son zonas de énfasis (donde falta pintar), no parches: entra lo que cae adentro (un
   * poco agrandado) y es del color de la parte, con la forma que tiene en la imagen. El valor es cuánto puede diferir el color
   * en el plano (a, b) de OKLab de una zona elegida (el brillo puede cambiar bastante: la sombra del mismo color). Sirve cuando
   * la marca es un lazo flojo junto a un parche enorme de otro color (el azul del cuerpo de Greninja pegado a unas manchitas crema).
   */
  readonly tone?: number;
  /**
   * `literal` en la fuente: la marca `add` entra píxel por píxel, sin elegir parches. Sirve para marcas calculadas por color desde
   * la propia imagen, cuando el voto por parches se llevaría lo que un degradé pega a la parte (las líneas marrones del caparazón de Tapu Fini).
   */
  readonly literal?: boolean;
  /**
   * `keepMarks` en la fuente: lo que pide la marca `add` no se recorta por quedar del otro lado de un trazo (`acrossLines`). Para
   * las marcas que el usuario dibujó pegadas a una línea (el borde del ojo de Sceptile).
   */
  readonly keepMarks?: boolean;
  /** `contain` en la fuente: el pintado no pasa de una línea (ver `stopAtLines`). */
  readonly contain?: boolean;
  /**
   * `lines` en la fuente: los trazos quedan sin pintar, para que se sigan viendo mientras se cambia el color. Sale de la
   * máscara todo píxel con brillo menor que este número (y, con `linesGrow`, lo pegado a ellos a esa distancia). Gana
   * sobre las marcas y el margen.
   */
  readonly lines?: number;
  readonly linesGrow?: number;
  /**
   * `thinLines` en la fuente: sale también el centro de los trazos finos que no llegan a ser oscuros (los de la tuerca de
   * Melmetal): píxeles con brillo menor que `below` que son lo más oscuro a lo ancho y tienen a los dos lados algo al menos
   * `contrast` más claro.
   */
  readonly thinLines?: ThinLines;
  /** `tight` en la fuente: la máscara es exactamente lo elegido, sin el píxel de margen (que junto a una zona viva pinta su borde). */
  readonly tight?: boolean;
  /** Piezas (4 vecinos) de la máscara con menos de este número de píxeles salen al final (`minPiece` en la fuente): restos de bordes entre dos colores. */
  readonly minPiece?: number;
  /** Varita que saca (`erase` en la fuente): `[x, y, tolerancia?]`; sale de la máscara la mancha de color parecido al punto, con su forma. */
  readonly erase?: readonly (readonly [number, number] | readonly [number, number, number])[];
  /** Varita que suma (`wand` en la fuente): `[x, y, tolerancia?]`; entra en la máscara la mancha de color parecido al punto, con su forma. */
  readonly wand?: readonly (readonly [number, number] | readonly [number, number, number])[];
  /** `keepOut` en la fuente: cajas `[x0, y0, x1, y1]` (de 0 a 1) donde el cierre de bordes no suma nada. */
  readonly keepOut?: readonly (readonly [number, number, number, number])[];
}

/** Negro o casi negro: no se separa de los contornos y nunca se pregunta. */
export function isPureBlack(lab: Lab): boolean {
  return lab.L < PURE_BLACK.L && chroma(lab) < PURE_BLACK.C;
}

/** Tono de piel según `SKIN`. */
export function isSkin(lab: Lab): boolean {
  const c = chroma(lab);
  const h = hue(lab);
  return h >= SKIN.hueMin && h <= SKIN.hueMax && c >= SKIN.chromaMin && c <= SKIN.chromaMax && lab.L >= SKIN.lightnessMin;
}

function areaShare(pixels: number, analysis: Analysis): number {
  return analysis.figurePixels === 0 ? 0 : pixels / analysis.figurePixels;
}

/** ¿Puede esta zona ser una parte de color? (croma, área, no negra y, si se pide, no piel). */
function isColoredCandidate(region: Region, analysis: Analysis, options: RuleOptions): boolean {
  return (
    region.chroma >= RULES.minChroma &&
    areaShare(region.pixels, analysis) >= RULES.minArea &&
    !isPureBlack(region.lab) &&
    !(options.excludeSkin && isSkin(region.lab))
  );
}

export interface ValidPart {
  readonly ok: true;
  /** Zonas elegidas por las semillas. */
  readonly regions: readonly number[];
  /** Máscara final (con margen). */
  readonly mask: Uint8Array;
  readonly answer: string;
  /** Fracción de la figura que cubre la parte, sin margen. */
  readonly area: number;
  readonly chroma: number;
  readonly lab: Lab;
}

export interface InvalidPart {
  readonly ok: false;
  readonly problems: readonly string[];
}

const percent = (value: number) => `${(value * 100).toFixed(1).replace('.', ',')} %`;
const decimal = (value: number) => value.toFixed(3).replace('.', ',');

/** Valida una parte definida por sus semillas y arma su máscara y su color. */
export function evaluatePart(
  analysis: Analysis,
  seeds: readonly (readonly [number, number])[],
  options: RuleOptions,
  exclude: readonly (readonly [number, number])[] = [],
): ValidPart | InvalidPart {
  const problems: string[] = [];
  const chosen: number[] = [];
  for (const seed of seeds) {
    const { x, y } = seedPixel(seed, analysis.width, analysis.height);
    if (!analysis.figure[y * analysis.width + x]) {
      problems.push(`la semilla [${seed.join(', ')}] cae fuera de la figura`);
      continue;
    }
    const region = regionAtSeed(analysis, seed);
    if (region < 0) {
      problems.push(`la semilla [${seed.join(', ')}] no cae en ningún grupo de color`);
      continue;
    }
    if (!chosen.includes(region)) chosen.push(region);
  }
  if (problems.length > 0) return { ok: false, problems };
  if (chosen.length === 0) return { ok: false, problems: ['no tiene semillas'] };

  // Los puntos de exclusión sacan piezas enteras del mismo color que no se preguntan.
  // Las piezas se sacan zona por zona (en cada una por separado, antes de juntarlas): así una pieza que solo toca otra zona
  // elegida (el imán de Magnemite, pegado a la esfera) se puede sacar sin llevarse la esfera.
  const total = analysis.width * analysis.height;
  const core = new Uint8Array(total);
  const removed = new Uint8Array(total);
  const hit = new Set<string>();
  const cores = chosen.map((region) => coreMask(analysis, [region], options.tinySpots));
  // Primero cada punto saca solo la pieza en la que cae justo; los que no caen en ninguna buscan la más cercana (un punto
  // sobre un contorno). Así un tornillo pegado a una esfera no se lleva la esfera de otra zona.
  const apply = (points: readonly (readonly [number, number])[], reach?: number) => {
    for (const mask of cores) {
      const pieces = removePieces(mask, points, analysis.width, analysis.height, reach);
      for (let index = 0; index < total; index++) if (pieces.removed[index]) removed[index] = 1;
      const missed = new Set(pieces.missed.map((point) => point.join(',')));
      for (const point of points) if (!missed.has(point.join(','))) hit.add(point.join(','));
    }
  };
  apply(exclude, 0);
  apply(exclude.filter((point) => !hit.has(point.join(','))));
  for (const mask of cores) for (let index = 0; index < total; index++) if (mask[index]) core[index] = 1;
  for (const point of exclude) if (!hit.has(point.join(','))) problems.push(`el punto de exclusión [${point.join(', ')}] no cae en ninguna pieza de la parte`);
  if (problems.length > 0) return { ok: false, problems };
  // `cut` y los límites de brillo y croma sacan; `fill` es lo último y gana sobre todo: un círculo de relleno chico dentro
  // de un corte grande devuelve la piel pegada a un ojo (Illumise), y también gana sobre los puntos de exclusión (una pierna
  // en la misma pieza que unas hojas excluidas).
  for (const [cx, cy, radius, distance] of options.cut ?? []) cutCircle(analysis, chosen, cx, cy, radius, removed, distance ?? RULES.cutDistance);
  for (const [x, y, tolerance] of options.erase ?? []) {
    const blob = new Uint8Array(total);
    wandRegion(analysis, [x, y], tolerance ?? RULES.wandTolerance, blob);
    // Se agranda un píxel: el borde suavizado de un ojo o una boca no tiene que quedar pintado como un anillo.
    const grown = dilate(blob, analysis.width, analysis.height, 1);
    for (let index = 0; index < total; index++) if (grown[index]) removed[index] = 1;
  }
  /**
   * Lo que salió por un límite general (brillo, croma, el dibujo `limit`) o solo por el píxel de margen de una marca:
   * ahí el cierre de bordes puede devolver el borde suave de la parte. Lo sacado a pedido no vuelve.
   */
  const trimmed = new Uint8Array(total);
  const trim = (index: number) => {
    if (removed[index]) return;
    removed[index] = 1;
    trimmed[index] = 1;
  };
  if (options.minLightness !== undefined) for (let index = 0; index < total; index++) if (analysis.lightness[index] < options.minLightness) trim(index);
  if (options.maxLightness !== undefined) for (let index = 0; index < total; index++) if (analysis.lightness[index] > options.maxLightness) trim(index);
  if (options.minChroma !== undefined) for (let index = 0; index < total; index++) if (analysis.chromaMap[index] < options.minChroma) trim(index);
  if (options.maxChroma !== undefined) for (let index = 0; index < total; index++) if (analysis.chromaMap[index] > options.maxChroma) trim(index);
  /** Saca un píxel a pedido (no por un límite): no vuelve a entrar. */
  const discard = (index: number) => {
    core[index] = 0;
    removed[index] = 1;
    trimmed[index] = 0;
  };
  for (let index = 0; index < total; index++) if (removed[index]) core[index] = 0;
  if (options.open !== undefined) {
    const opened = open(core, analysis.width, analysis.height, options.open);
    for (let index = 0; index < total; index++) if (core[index] && !opened[index]) discard(index);
  }
  const filled = new Uint8Array(total);
  for (const point of options.flood ?? []) floodRegion(analysis, point, filled);
  for (const [cx, cy, radius, distance] of options.fill ?? []) fillCircle(analysis, chosen, cx, cy, radius, filled, distance ?? RULES.fillDistance, distance !== undefined);
  for (const [x, y, tolerance] of options.wand ?? []) wandRegion(analysis, [x, y], tolerance ?? RULES.wandTolerance, filled);
  // El dibujo del usuario recorta primero; lo que suman flood, fill y wand (pedidos puntuales) entra igual, aunque caiga afuera.
  if (options.limit) for (let index = 0; index < total; index++) if (!options.limit[index]) { core[index] = 0; trim(index); }
  for (let index = 0; index < total; index++) if (filled[index]) { core[index] = 1; removed[index] = 0; }
  // Las marcas del usuario mandan sobre todo lo anterior. Cada una elige parches enteros de la imagen, así los bordes siguen el dibujo.
  if (options.exact) {
    core.fill(0);
    removed.fill(0);
  }
  /** Lo que piden las marcas `add`. */
  const asked = new Uint8Array(total);
  if (options.add || options.remove || options.drop) {
    const patches = patchesOf(analysis);
    // Una mancha que pide `add` no se va por el voto de `remove` (una marca de sumar nueva gana sobre una de sacar vieja que roza la misma mancha); solo la saca el trazo mismo.
    if (options.add && options.literal) {
      for (let index = 0; index < total; index++) if (options.add[index] && analysis.alpha[index] > 0) { core[index] = 1; removed[index] = 0; asked[index] = 1; }
    } else if (options.add && options.tone !== undefined) {
      const reach = dilate(options.add, analysis.width, analysis.height, RULES.toneReach);
      const colors = chosen.map((region) => analysis.regions[region].lab);
      for (let index = 0; index < total; index++) {
        if (!reach[index] || !analysis.valid[index]) continue;
        const lab = rgbToOklab(analysis.data[index * 4], analysis.data[index * 4 + 1], analysis.data[index * 4 + 2]);
        if (!colors.some((color) => Math.hypot(lab.a - color.a, lab.b - color.b) <= options.tone! && Math.abs(lab.L - color.L) <= RULES.toneLightness)) continue;
        core[index] = 1;
        removed[index] = 0;
        asked[index] = 1;
      }
    } else if (options.add) {
      const voted = votePatches(patches, options.add, analysis, options.loose);
      // Con marcas flojas, el trazo también encierra un poco de lo de alrededor: solo quedan los píxeles del tono de la parte.
      const tones = options.loose ? chosen.map((region) => hue(analysis.regions[region].lab)) : [];
      const sameTone = (index: number) => {
        if (!options.loose) return true;
        const lab = rgbToOklab(analysis.data[index * 4], analysis.data[index * 4 + 1], analysis.data[index * 4 + 2]);
        return chroma(lab) >= RULES.looseChroma && tones.some((tone) => Math.abs(((hue(lab) - tone + 540) % 360) - 180) <= RULES.looseHue);
      };
      for (let index = 0; index < total; index++) if (voted[index] && sameTone(index)) { core[index] = 1; removed[index] = 0; asked[index] = 1; }
    }
    for (const point of options.drop ?? []) {
      const patch = patchAt(patches, point, analysis);
      if (!patch) continue;
      const blob = new Uint8Array(total);
      for (let index = 0; index < total; index++) if (patches.labels[index] === patch) blob[index] = 1;
      // Un píxel de margen: el borde suave del hocico o de un ojo no tiene que quedar pintado como un anillo.
      const grown = dilate(blob, analysis.width, analysis.height, 1);
      for (let index = 0; index < total; index++) if (grown[index]) discard(index);
    }
    if (options.remove) {
      const voted = votePatches(patches, options.remove, analysis, options.loose);
      const ring = dilate(voted, analysis.width, analysis.height, 1);
      // Además sale todo lo pintado que quedó adentro del trazo (un resto pegado al borde de otra mancha no es un parche propio).
      const inside = dilate(options.remove, analysis.width, analysis.height, 1);
      for (let index = 0; index < total; index++) {
        if (options.remove[index] || (voted[index] && !asked[index])) discard(index);
        else if (inside[index] || (ring[index] && !asked[index])) {
          core[index] = 0;
          trim(index);
        }
      }
    }
  }
  // Una banda de otro tono que una marca floja pintó de más (`peel`): sale con la forma que tiene en la imagen, y gana sobre las marcas.
  for (const [x, y, tolerance] of options.peel ?? []) {
    const blob = new Uint8Array(total);
    wandRegion(analysis, [x, y], tolerance ?? RULES.wandTolerance, blob);
    const grown = dilate(blob, analysis.width, analysis.height, 1);
    for (let index = 0; index < total; index++) if (grown[index]) discard(index);
  }
  if (options.minPiece !== undefined) {
    const { labels, sizes } = components(core, analysis.width, analysis.height);
    for (let index = 0; index < total; index++) if (core[index] && sizes[labels[index]] < options.minPiece) discard(index);
  }
  let pixels = 0;
  const chromas: number[] = [];
  for (let index = 0; index < core.length; index++) {
    if (!core[index]) continue;
    pixels++;
    chromas.push(analysis.chromaMap[index]);
  }
  // El color correcto es el que más predomina en la parte (pedido del usuario, 2026-12-01), no el de las sombras.
  const color = dominantColor(core, analysis.data, analysis.valid);
  const lab = rgbToOklab(...color);
  const partChroma = median(chromas);
  const area = areaShare(pixels, analysis);

  if (isPureBlack(lab)) problems.push(`es negra o casi negra (brillo ${decimal(lab.L)}, croma ${decimal(chroma(lab))})`);
  const minArea = options.small ? RULES.minSmallArea : RULES.minArea;
  if (area < minArea) problems.push(`cubre solo el ${percent(area)} de la figura (mínimo ${percent(minArea)})`);
  if (partChroma < RULES.minChroma && !options.allowGray) {
    const alternative = analysis.regions.some(
      (region, index) => !chosen.includes(index) && isColoredCandidate(region, analysis, options) && areaShare(region.pixels, analysis) >= RULES.grayAlternativeArea,
    );
    if (alternative) problems.push(`es gris (croma ${decimal(partChroma)}) y el personaje tiene otra parte de color`);
  }
  if (problems.length > 0) return { ok: false, problems };

  let mask = buildMask(analysis, chosen, options.tight ? 0 : undefined, core, removed);
  // Lo que suman las marcas, la varita o el relleno es pedido puntual: no lo saca el corte por líneas.
  if (options.contain) mask = stopAtLines(analysis, chosen, mask, filled.map((value, index) => value | asked[index]));
  if (options.lines !== undefined) clearLines(analysis, mask, options.lines, options.linesGrow ?? 0);
  if (options.thinLines) for (let index = 0; index < total; index++) if (mask[index] && isThinLine(analysis, index, options.thinLines)) mask[index] = 0;
  // Último paso: lo que quedó sin pintar junto a los contornos. No vuelve a entrar nada de lo que la fuente sacó.
  const taken = removed.map((value, index) => (trimmed[index] ? 0 : value));
  const barred = barredPixels(analysis, taken, options);
  const found = closeEdges(analysis.data, analysis.width, analysis.height, mask, blockedPixels(analysis, options));
  for (const index of found.keys()) if (!barred[index]) mask[index] = 1;
  // Y lo contrario: la orilla que haya quedado del otro lado de un trazo sale, venga de donde venga.
  const kept = options.keepMarks ? filled.map((value, index) => value | asked[index]) : filled;
  for (const index of acrossLines(analysis.data, analysis.width, analysis.height, mask, kept)) mask[index] = 0;

  return {
    ok: true,
    regions: chosen,
    mask,
    answer: rgbToHex(...color),
    area,
    chroma: partChroma,
    lab,
  };
}

/** Saca de la máscara los píxeles de los trazos (más oscuros que `limit`) y, con `grow`, los que están pegados a ellos. */
function clearLines(analysis: Analysis, mask: Uint8Array, limit: number, grow: number): void {
  const lines = lineMask(analysis, limit, grow);
  for (let index = 0; index < mask.length; index++) if (lines[index]) mask[index] = 0;
}

/** Los píxeles de trazo de `lines`, ensanchados `grow`. */
function lineMask(analysis: Analysis, limit: number, grow: number): Uint8Array {
  const dark = new Uint8Array(analysis.width * analysis.height);
  for (let index = 0; index < dark.length; index++) if (analysis.alpha[index] > 0 && analysis.lightness[index] < limit) dark[index] = 1;
  return grow > 0 ? dilate(dark, analysis.width, analysis.height, grow) : dark;
}

/** Lo que el cierre de bordes ni siquiera mira: los trazos de las marcas `remove` y las cajas `keepOut`. */
function blockedPixels(analysis: Analysis, options: RuleOptions): Uint8Array {
  const { width, height } = analysis;
  const blocked = new Uint8Array(width * height);
  if (options.remove) for (let index = 0; index < blocked.length; index++) if (options.remove[index]) blocked[index] = 1;
  for (const [x0, y0, x1, y1] of options.keepOut ?? []) {
    for (let y = Math.floor(y0 * height); y <= Math.min(height - 1, Math.ceil(y1 * height)); y++) {
      for (let x = Math.floor(x0 * width); x <= Math.min(width - 1, Math.ceil(x1 * width)); x++) blocked[y * width + x] = 1;
    }
  }
  return blocked;
}

/**
 * De lo que el cierre encuentra, lo que no entra: lo que se sacó a pedido y las líneas que tienen que verse. Se descarta
 * al final para que no parta las piezas en pedacitos que después parezcan restos de borde.
 */
function barredPixels(analysis: Analysis, removed: Uint8Array, options: RuleOptions): Uint8Array {
  const barred = Uint8Array.from(removed);
  if (options.lines !== undefined) {
    const lines = lineMask(analysis, options.lines, options.linesGrow ?? 0);
    for (let index = 0; index < barred.length; index++) if (lines[index]) barred[index] = 1;
  }
  if (options.thinLines) for (let index = 0; index < barred.length; index++) if (isThinLine(analysis, index, options.thinLines)) barred[index] = 1;
  return barred;
}

export interface ThinLines {
  readonly contrast: number;
  readonly below: number;
}

/** ¿Es el centro de un trazo fino? Lo más oscuro a lo ancho en alguna de las cuatro direcciones, con claro a los dos lados. */
function isThinLine(analysis: Analysis, index: number, thin: ThinLines): boolean {
  const { width, height, alpha, lightness } = analysis;
  const own = lightness[index];
  if (alpha[index] === 0 || own >= thin.below) return false;
  const x = index % width;
  const y = (index - x) / width;
  // Fuera de la imagen o transparente cuenta como claro: el fondo.
  const at = (px: number, py: number) => (px < 0 || py < 0 || px >= width || py >= height || alpha[py * width + px] === 0 ? 1 : lightness[py * width + px]);
  return ([[1, 0], [0, 1], [1, 1], [1, -1]] as const).some(([dx, dy]) => {
    if (own > at(x + dx, y + dy) || own > at(x - dx, y - dy)) return false;
    const side = (sign: number) => Math.max(at(x + sign * dx, y + sign * dy), at(x + 2 * sign * dx, y + 2 * sign * dy));
    return Math.min(side(1), side(-1)) - own >= thin.contrast;
  });
}

/** Marca en `removed` los píxeles del círculo que no son del color de ninguna zona elegida (pupilas, reflejos, lenguas). */
function cutCircle(analysis: Analysis, chosen: readonly number[], cx: number, cy: number, radius: number, removed: Uint8Array, distance: number): void {
  const { width, height, data, alpha } = analysis;
  const colors = chosen.map((region) => analysis.regions[region].lab);
  const r = radius * width;
  const x0 = Math.max(0, Math.floor(cx * width - r));
  const x1 = Math.min(width - 1, Math.ceil(cx * width + r));
  const y0 = Math.max(0, Math.floor(cy * height - r));
  const y1 = Math.min(height - 1, Math.ceil(cy * height + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if ((x + 0.5 - cx * width) ** 2 + (y + 0.5 - cy * height) ** 2 > r * r) continue;
      const index = y * width + x;
      if (alpha[index] === 0) continue;
      const lab = rgbToOklab(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]);
      const near = Math.min(...colors.map((color) => Math.hypot(lab.L - color.L, lab.a - color.a, lab.b - color.b)));
      if (near > distance || distance === 0) removed[index] = 1;
    }
  }
}

/**
 * Marca en `filled` la región que contiene el punto, cerrada por los contornos: píxeles opacos con brillo de
 * `RULES.floodBarrier` o más, conectados en cruz. Los contornos y los trazos oscuros la frenan.
 */
function floodRegion(analysis: Analysis, point: readonly [number, number], filled: Uint8Array): void {
  const { width, height, alpha, lightness } = analysis;
  const { x, y } = seedPixel(point, width, height);
  const open = (index: number) => alpha[index] > 0 && lightness[index] >= RULES.floodBarrier && !filled[index];
  const start = y * width + x;
  if (!open(start)) return;
  const stack = [start];
  filled[start] = 1;
  while (stack.length > 0) {
    const index = stack.pop()!;
    const px = index % width;
    const py = (index - px) / width;
    for (const next of [px > 0 ? index - 1 : -1, px < width - 1 ? index + 1 : -1, py > 0 ? index - width : -1, py < height - 1 ? index + width : -1]) {
      if (next < 0 || !open(next)) continue;
      filled[next] = 1;
      stack.push(next);
    }
  }
}

/**
 * Varita mágica: marca en `out` la mancha que contiene el punto, con su forma real: píxeles opacos conectados en cruz cuyo
 * color OKLab queda a `tolerance` o menos del color del punto (mediana de 3 × 3). No es un círculo: sigue lo que dibuja la imagen.
 */
function wandRegion(analysis: Analysis, point: readonly [number, number], tolerance: number, out: Uint8Array): void {
  const { width, height, data, alpha } = analysis;
  const { x, y } = seedPixel(point, width, height);
  const start = y * width + x;
  if (alpha[start] === 0) return;
  const ls: number[] = [];
  const as: number[] = [];
  const bs: number[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const px = x + dx;
      const py = y + dy;
      if (px < 0 || py < 0 || px >= width || py >= height || alpha[py * width + px] === 0) continue;
      const lab = rgbToOklab(data[(py * width + px) * 4], data[(py * width + px) * 4 + 1], data[(py * width + px) * 4 + 2]);
      ls.push(lab.L);
      as.push(lab.a);
      bs.push(lab.b);
    }
  }
  const target = { L: median(ls), a: median(as), b: median(bs) };
  const seen = new Uint8Array(width * height);
  const matches = (index: number) => {
    if (alpha[index] === 0) return false;
    const lab = rgbToOklab(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]);
    return Math.hypot(lab.L - target.L, lab.a - target.a, lab.b - target.b) <= tolerance;
  };
  const stack = [start];
  seen[start] = 1;
  out[start] = 1;
  while (stack.length > 0) {
    const index = stack.pop()!;
    const px = index % width;
    const py = (index - px) / width;
    for (const next of [px > 0 ? index - 1 : -1, px < width - 1 ? index + 1 : -1, py > 0 ? index - width : -1, py < height - 1 ? index + width : -1]) {
      if (next < 0 || seen[next]) continue;
      seen[next] = 1;
      if (!matches(next)) continue;
      out[next] = 1;
      stack.push(next);
    }
  }
}

/**
 * Parches de la imagen: grupos de píxeles válidos (sólidos y sin trazo oscuro fino) conectados en cruz cuyos vecinos difieren
 * en color OKLab a lo sumo `RULES.patchStep`. Un contorno o un cambio de color cortan el parche; una sombra suave no.
 */
export function patchesOf(analysis: Analysis): { labels: Int32Array; sizes: number[] } {
  const { width, height, valid, data } = analysis;
  const total = width * height;
  const labs = new Float32Array(total * 3);
  for (let index = 0; index < total; index++) {
    if (!valid[index]) continue;
    const lab = rgbToOklab(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]);
    labs[index * 3] = lab.L;
    labs[index * 3 + 1] = lab.a;
    labs[index * 3 + 2] = lab.b;
  }
  const near = (first: number, second: number) =>
    Math.hypot(labs[first * 3] - labs[second * 3], labs[first * 3 + 1] - labs[second * 3 + 1], labs[first * 3 + 2] - labs[second * 3 + 2]) <= RULES.patchStep;
  const labels = new Int32Array(total);
  const sizes: number[] = [0];
  for (let start = 0; start < total; start++) {
    if (!valid[start] || labels[start]) continue;
    const label = sizes.length;
    let size = 0;
    labels[start] = label;
    const stack = [start];
    while (stack.length > 0) {
      const index = stack.pop()!;
      size++;
      const px = index % width;
      const py = (index - px) / width;
      for (const next of [px > 0 ? index - 1 : -1, px < width - 1 ? index + 1 : -1, py > 0 ? index - width : -1, py < height - 1 ? index + width : -1]) {
        if (next < 0 || labels[next] || !valid[next] || !near(index, next)) continue;
        labels[next] = label;
        stack.push(next);
      }
    }
    sizes.push(size);
  }
  return { labels, sizes };
}

/** El parche del píxel de un punto `[x, y]`, o el más cercano a menos de `SEED_REACH` píxeles si cayó sobre un trazo. 0 si no hay ninguno. */
function patchAt(patches: { labels: Int32Array }, point: readonly [number, number], analysis: Analysis): number {
  const { width, height } = analysis;
  const { x, y } = seedPixel(point, width, height);
  let best = 0;
  let bestDistance = Infinity;
  for (let dy = -6; dy <= 6; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      const distance = dx * dx + dy * dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || distance > 36 || distance >= bestDistance) continue;
      if (patches.labels[ny * width + nx]) {
        best = patches.labels[ny * width + nx];
        bestDistance = distance;
      }
    }
  }
  return best;
}

/**
 * Los píxeles de los parches que cubre una marca del usuario. Cada trazo cerrado (una componente de la marca) elige los parches
 * que tiene adentro en su mayoría y, si es chico y cae dentro de un parche más grande, ese parche entero.
 */
export function votePatches(patches: { labels: Int32Array; sizes: number[] }, mark: Uint8Array, analysis: Analysis, wholeOnly = false): Uint8Array {
  // Las capas de la marca (una por pasada de correcciones, ver `loadMark`) votan por separado y se suman: una marca nueva que
  // toca una vieja no tiene que juntarse con ella en un solo trazo, que cambiaría a qué parche le toca la mayoría.
  const layers = new Set<number>();
  for (const value of mark) if (value) layers.add(value);
  if (layers.size > 1) {
    const joined = new Uint8Array(mark.length);
    for (const layer of layers) {
      const single = new Uint8Array(mark.length);
      for (let index = 0; index < mark.length; index++) if (mark[index] === layer) single[index] = 1;
      const voted = votePatches(patches, single, analysis, wholeOnly);
      for (let index = 0; index < joined.length; index++) if (voted[index]) joined[index] = 1;
    }
    return joined;
  }
  const { width, height } = analysis;
  const { labels: markLabels, sizes: markSizes } = components(mark, width, height);
  const overlap = new Map<number, Map<number, number>>();
  for (let index = 0; index < mark.length; index++) {
    const markLabel = markLabels[index];
    const patch = patches.labels[index];
    if (!markLabel || !patch) continue;
    const counts = overlap.get(markLabel) ?? new Map<number, number>();
    counts.set(patch, (counts.get(patch) ?? 0) + 1);
    overlap.set(markLabel, counts);
  }
  const whole = new Set<number>();
  const local = new Set<number>();
  for (const [markLabel, counts] of overlap) {
    let best = 0;
    let bestCount = 0;
    for (const [patch, count] of counts) {
      if (count / patches.sizes[patch] >= RULES.patchVote) whole.add(patch);
      if (count > bestCount) {
        best = patch;
        bestCount = count;
      }
    }
    // Con `wholeOnly` (marcas flojas, `loose` en la fuente) el trazo encierra lo que se quiere pero también lo de alrededor: no se lleva el parche más cubierto.
    if (wholeOnly || !best || bestCount / markSizes[markLabel] < RULES.patchMarkShare) continue;
    // Una marca chica sobre un parche enorme (una sombra suave que une todo el pelaje) no se lleva el parche: solo lo que la rodea.
    if (patches.sizes[best] <= RULES.patchGrow * markSizes[markLabel]) whole.add(best);
    else local.add(best);
  }
  const near = dilate(mark, width, height, RULES.patchReach);
  const result = new Uint8Array(mark.length);
  for (let index = 0; index < mark.length; index++) {
    const patch = patches.labels[index];
    if (patch && (whole.has(patch) || (near[index] && local.has(patch)))) result[index] = 1;
  }
  return result;
}

/** Suma al núcleo los píxeles del círculo cercanos al color de alguna zona elegida (los oscuros, solo si la zona es oscura). */
function fillCircle(analysis: Analysis, chosen: readonly number[], cx: number, cy: number, radius: number, core: Uint8Array, distance: number, explicit: boolean): void {
  const { width, height, data, alpha, lightness } = analysis;
  const colors = chosen.map((region) => analysis.regions[region].lab);
  const r = radius * width;
  for (let y = Math.max(0, Math.floor(cy * height - r)); y <= Math.min(height - 1, Math.ceil(cy * height + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx * width - r)); x <= Math.min(width - 1, Math.ceil(cx * width + r)); x++) {
      if ((x + 0.5 - cx * width) ** 2 + (y + 0.5 - cy * height) ** 2 > r * r) continue;
      const index = y * width + x;
      // Los píxeles casi negros solo entran si la zona misma es oscura (las púas azul marino de Lugia) o si el círculo trae su
      // distancia (las sombras profundas de Aggron): entonces decide la distancia, que deja afuera los contornos negros.
      if (alpha[index] === 0 || (!explicit && lightness[index] < DARK.L && colors.every((color) => color.L >= DARK.L + 0.1))) continue;
      const lab = rgbToOklab(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]);
      if (colors.some((color) => Math.hypot(lab.L - color.L, lab.a - color.a, lab.b - color.b) <= distance)) core[index] = 1;
    }
  }
}

export interface Proposal {
  /** Zona propuesta (índice en `analysis.regions`). */
  readonly region: number;
  readonly seed: [number, number];
}

/**
 * Propuesta de parte: la zona de color más grande que cumple las reglas (croma, área, no negra y, con
 * `excludeSkin`, no piel); si no hay ninguna, la blanca o gris más grande. `null` si no hay ninguna válida.
 */
export function propose(analysis: Analysis, options: RuleOptions): Proposal | null {
  const usable = analysis.regions
    .map((region, index) => ({ region, index }))
    .filter(
      ({ region }) =>
        areaShare(region.pixels, analysis) >= RULES.minArea &&
        !isPureBlack(region.lab) &&
        !(options.excludeSkin && isSkin(region.lab)),
    );
  const colored = usable.filter(({ region }) => region.chroma >= RULES.minChroma);
  const pick = colored[0] ?? usable[0];
  if (pick === undefined) return null;
  return { region: pick.index, seed: interiorSeed(pick.region.mask, analysis.width, analysis.height) };
}

/** Resumen de una zona para las hojas de detalle y la calibración. */
export function describeRegion(region: Region, analysis: Analysis): string {
  const lab = region.lab;
  return [
    rgbToHex(...region.color),
    `área ${percent(areaShare(region.pixels, analysis))}`,
    `L ${decimal(lab.L)}`,
    `C ${decimal(chroma(lab))}`,
    `h ${Math.round(hue(lab))}°`,
    `Cmed ${decimal(region.chroma)}`,
    isPureBlack(lab) ? 'negro' : '',
    isSkin(lab) ? 'piel' : '',
  ]
    .filter((part) => part !== '')
    .join(' · ');
}
