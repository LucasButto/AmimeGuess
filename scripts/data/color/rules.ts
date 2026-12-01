// Reglas del modo Color (SPEC "Modo Color"): qué zona puede ser una parte, la validación de una parte curada y la
// propuesta automática de la parte de un personaje.

import { PURE_BLACK, RULES, SKIN } from './config.ts';
import { chroma, hue, rgbToHex, rgbToOklab, type Lab } from './oklab.ts';
import { buildMask, coreMask, interiorSeed, median, regionAtSeed, removePieces, seedPixel, zoneColor, type Analysis, type Region } from './segment.ts';

export interface RuleOptions {
  /** Si es true, una zona con tono de piel no cuenta como parte de color ni se propone. */
  readonly excludeSkin: boolean;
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
  const pieces = removePieces(coreMask(analysis, chosen), exclude, analysis.width, analysis.height);
  for (const point of pieces.missed) problems.push(`el punto de exclusión [${point.join(', ')}] no cae en ninguna pieza de la parte`);
  if (problems.length > 0) return { ok: false, problems };
  const core = pieces.core;
  let pixels = 0;
  const chromas: number[] = [];
  for (let index = 0; index < core.length; index++) {
    if (!core[index]) continue;
    pixels++;
    chromas.push(analysis.chromaMap[index]);
  }
  const color = zoneColor(core, analysis.data, analysis.lightness);
  const lab = rgbToOklab(...color);
  const partChroma = median(chromas);
  const area = areaShare(pixels, analysis);

  if (isPureBlack(lab)) problems.push(`es negra o casi negra (brillo ${decimal(lab.L)}, croma ${decimal(chroma(lab))})`);
  if (area < RULES.minArea) problems.push(`cubre solo el ${percent(area)} de la figura (mínimo ${percent(RULES.minArea)})`);
  if (partChroma < RULES.minChroma) {
    const alternative = analysis.regions.some(
      (region, index) => !chosen.includes(index) && isColoredCandidate(region, analysis, options),
    );
    if (alternative) problems.push(`es gris (croma ${decimal(partChroma)}) y el personaje tiene otra parte de color`);
  }
  if (problems.length > 0) return { ok: false, problems };

  return {
    ok: true,
    regions: chosen,
    mask: buildMask(analysis, chosen, undefined, core, pieces.removed),
    answer: rgbToHex(...color),
    area,
    chroma: partChroma,
    lab,
  };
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
