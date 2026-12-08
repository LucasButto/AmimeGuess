import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { loadMark, run } from '../color.ts';
import { rgbToOklab, chroma } from './oklab.ts';
import { MERGE_FINE, MERGE_STRICT } from './config.ts';
import { encodeMask } from './png.ts';
import { evaluatePart, isPureBlack, isSkin, patchesOf, propose, votePatches } from './rules.ts';
import { analyze, dominantColor, mergeCenters, regionAtSeed, stopAtLines, type RgbaImage } from './segment.ts';

// En Windows, la caché de sharp deja abiertos los archivos y no se puede borrar la carpeta temporal.
sharp.cache(false);

// --- Imágenes sintéticas chicas ------------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

/** Lienzo transparente de `size` × `size` donde se pintan rectángulos opacos. */
function canvas(size: number) {
  const data = new Uint8Array(size * size * 4);
  const image: RgbaImage = { width: size, height: size, data };
  const fill = (x0: number, y0: number, width: number, height: number, [r, g, b]: Rgb) => {
    for (let y = y0; y < y0 + height; y++) {
      for (let x = x0; x < x0 + width; x++) {
        const index = (y * size + x) * 4;
        data[index] = r;
        data[index + 1] = g;
        data[index + 2] = b;
        data[index + 3] = 255;
      }
    }
  };
  return { image, fill };
}

/** Semilla normalizada del centro del píxel (x, y) en un lienzo de `size`. */
const at = (x: number, y: number, size: number): [number, number] => [(x + 0.5) / size, (y + 0.5) / size];

const RED: Rgb = [220, 60, 60];
const RED_SHADOW: Rgb = [150, 35, 40];
const BLUE: Rgb = [50, 90, 210];
const DARK_GRAY: Rgb = [74, 74, 74];
const BLACK: Rgb = [17, 17, 17];
const GREEN: Rgb = [60, 180, 80];
const SKIN_TONE: Rgb = [241, 202, 176];
const ORANGE_GI: Rgb = [230, 140, 2];

const NO_SKIN = { excludeSkin: false };

describe('OKLab', () => {
  it('coincide con los valores de referencia', () => {
    const white = rgbToOklab(255, 255, 255);
    expect(white.L).toBeCloseTo(1, 4);
    expect(chroma(white)).toBeCloseTo(0, 4);
    expect(rgbToOklab(0, 0, 0).L).toBeCloseTo(0, 6);
    // Valores publicados por Björn Ottosson para el rojo, el verde y el azul puros de sRGB.
    const red = rgbToOklab(255, 0, 0);
    expect(red.L).toBeCloseTo(0.62796, 4);
    expect(red.a).toBeCloseTo(0.22486, 4);
    expect(red.b).toBeCloseTo(0.12585, 4);
    const green = rgbToOklab(0, 255, 0);
    expect(green.L).toBeCloseTo(0.86644, 4);
    expect(green.a).toBeCloseTo(-0.23389, 4);
    expect(green.b).toBeCloseTo(0.1795, 4);
    const blue = rgbToOklab(0, 0, 255);
    expect(blue.L).toBeCloseTo(0.45201, 4);
    expect(blue.a).toBeCloseTo(-0.03246, 4);
    expect(blue.b).toBeCloseTo(-0.31153, 4);
  });
});

describe('fusión de grupos', () => {
  const lab = (rgb: Rgb) => rgbToOklab(...rgb);

  it('junta la luz y la sombra de un mismo color', () => {
    expect(mergeCenters([lab(RED), lab(RED_SHADOW)], 14)).toEqual([0, 0]);
  });

  it('no junta colores de distinto tono', () => {
    expect(mergeCenters([lab(RED), lab(BLUE), lab(GREEN)], 14)).toEqual([0, 1, 2]);
  });

  it('junta grises parecidos y no junta un gris con un color', () => {
    expect(mergeCenters([lab([120, 120, 120]), lab([140, 140, 140]), lab(RED)], 14)).toEqual([0, 0, 1]);
  });

  it('con fine "strict" separa el mismo tono con distinta saturación (crema y amarillo)', () => {
    const cream = lab([240, 236, 196]);
    const yellow = lab([242, 225, 150]);
    expect(mergeCenters([cream, yellow], 14, MERGE_FINE)).toEqual([0, 0]);
    expect(mergeCenters([cream, yellow], 14, MERGE_STRICT)).toEqual([0, 1]);
  });

  it('respeta el umbral de tono', () => {
    const orange = lab([230, 120, 40]);
    const amber = lab([230, 160, 40]);
    expect(mergeCenters([orange, amber], 30)).toEqual([0, 0]);
    expect(mergeCenters([orange, amber], 5)).toEqual([0, 1]);
  });
});

describe('selección por semillas', () => {
  // Cuerpo rojo con su sombra, un parche azul y un contorno negro fino de 1 px alrededor.
  function figure() {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(6, 6, 52, 52, BLACK);
    fill(7, 7, 50, 50, RED);
    fill(7, 40, 50, 17, RED_SHADOW);
    fill(30, 12, 14, 14, BLUE);
    return { image, size };
  }

  it('una semilla elige el grupo entero, con su sombra', () => {
    const { image, size } = figure();
    const analysis = analyze(image);
    const result = evaluatePart(analysis, [at(12, 12, size)], NO_SKIN);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // La sombra (y = 50) entra en la máscara; el parche azul no.
    expect(result.mask[50 * size + 20]).toBe(1);
    expect(result.mask[18 * size + 36]).toBe(0);
    expect(result.answer).toBe('#dc3c3c');
  });

  it('el margen no suma los trazos oscuros que la rodean (contornos, pupilas)', () => {
    const { image, size } = figure();
    const result = evaluatePart(analyze(image), [at(12, 12, size)], NO_SKIN);
    if (!result.ok) throw new Error('debería ser válida');
    expect(result.mask[12 * size + 12]).toBe(1);
    expect(result.mask[6 * size + 20]).toBe(0);
  });

  it('varias semillas suman sus grupos', () => {
    const { image, size } = figure();
    const analysis = analyze(image);
    const red = regionAtSeed(analysis, at(12, 12, size));
    const blue = regionAtSeed(analysis, at(36, 18, size));
    expect(red).not.toBe(blue);
    const result = evaluatePart(analysis, [at(12, 12, size), at(36, 18, size)], NO_SKIN);
    if (!result.ok) throw new Error('debería ser válida');
    expect(result.regions).toEqual([red, blue]);
    expect(result.mask[18 * size + 36]).toBe(1);
  });

  it('suma las manchas chicas del mismo color, aunque estén dentro de otra zona, y no las motas sueltas', () => {
    // Mitad roja y mitad azul; en el azul, una mancha roja de 5 × 5 (más chica que una zona) y una mota de 2 × 2.
    const size = 128;
    const { image, fill } = canvas(size);
    fill(4, 4, 120, 120, BLACK);
    fill(5, 5, 58, 118, RED);
    fill(63, 5, 60, 118, BLUE);
    fill(90, 60, 5, 5, RED);
    fill(100, 100, 2, 2, RED);
    const result = evaluatePart(analyze(image), [at(20, 20, size)], NO_SKIN);
    if (!result.ok) throw new Error('debería ser válida');
    expect(result.mask[62 * size + 92]).toBe(1);
    expect(result.mask[100 * size + 100]).toBe(0);
    expect(result.mask[30 * size + 80]).toBe(0);
  });

  it('un círculo cut saca lo que no es del color de la zona y, con distancia 0, todo lo de adentro', () => {
    const { image, size } = figure();
    const analysis = analyze(image);
    const kept = evaluatePart(analysis, [at(12, 12, size)], { ...NO_SKIN, cut: [[37 / size, 19 / size, 10 / size]] });
    const wiped = evaluatePart(analysis, [at(12, 12, size)], { ...NO_SKIN, cut: [[12.5 / size, 12.5 / size, 3 / size, 0]] });
    if (!kept.ok || !wiped.ok) throw new Error('deberían ser válidas');
    // El rojo dentro del círculo de color se conserva; el de distancia 0 saca también el rojo.
    expect(kept.mask[19 * size + 27]).toBe(1);
    expect(wiped.mask[12 * size + 12]).toBe(0);
    expect(wiped.mask[20 * size + 12]).toBe(1);
  });

  it('un círculo fill suma lo cercano al color de la zona que había quedado afuera', () => {
    const { image, size } = figure();
    const analysis = analyze(image);
    const center = 19 * size + 37;
    const plain = evaluatePart(analysis, [at(12, 12, size)], NO_SKIN);
    const near = evaluatePart(analysis, [at(12, 12, size)], { ...NO_SKIN, fill: [[37.5 / size, 19.5 / size, 3 / size, 0.05]] });
    const far = evaluatePart(analysis, [at(12, 12, size)], { ...NO_SKIN, fill: [[37.5 / size, 19.5 / size, 3 / size, 1]] });
    if (!plain.ok || !near.ok || !far.ok) throw new Error('deberían ser válidas');
    expect(plain.mask[center]).toBe(0);
    expect(near.mask[center]).toBe(0);
    expect(far.mask[center]).toBe(1);
  });

  it('maxChroma saca de la parte lo más saturado que el límite', () => {
    const { image, size } = figure();
    const analysis = analyze(image);
    const loose = evaluatePart(analysis, [at(12, 12, size)], { ...NO_SKIN, maxChroma: 1 });
    const strict = evaluatePart(analysis, [at(12, 12, size)], { ...NO_SKIN, maxChroma: 0.01 });
    expect(loose.ok).toBe(true);
    // La zona entera es más saturada que el límite: no queda nada que preguntar.
    expect(strict.ok).toBe(false);
  });

  it('el color de la parte es el que más predomina, no la sombra ni el brillo', () => {
    const size = 20;
    const { image, fill } = canvas(size);
    fill(0, 0, 20, 10, RED);
    fill(0, 10, 20, 6, RED_SHADOW);
    fill(0, 16, 20, 4, [250, 150, 150]);
    const mask = new Uint8Array(size * size).fill(1);
    expect(dominantColor(mask, image.data)).toEqual([...RED]);
  });

  it('con luz y sombra parecidas en cantidad, el color es el tono de luz', () => {
    const size = 20;
    const { image, fill } = canvas(size);
    fill(0, 0, 20, 9, RED);
    fill(0, 9, 20, 11, RED_SHADOW);
    const mask = new Uint8Array(size * size).fill(1);
    expect(dominantColor(mask, image.data)).toEqual([...RED]);
  });

  it('flood rellena la región cerrada por el contorno, sin pasar al otro lado', () => {
    const size = 40;
    const { image, fill } = canvas(size);
    fill(0, 0, 40, 40, RED);
    fill(10, 10, 20, 20, BLACK);
    fill(12, 12, 16, 16, [250, 160, 150]);
    const analysis = analyze(image);
    const result = evaluatePart(analysis, [at(2, 2, size)], { ...NO_SKIN, flood: [at(20, 20, size)] });
    if (!result.ok) throw new Error('debería ser válida');
    expect(result.mask[20 * size + 20]).toBe(1);
    expect(result.mask[13 * size + 13]).toBe(1);
    expect(result.mask[10 * size + 20]).toBe(0);
  });

  it('un punto de exclusión saca la pieza del mismo color donde cae', () => {
    // Dos piezas rojas separadas por un contorno: la grande es la parte, la chica (la de abajo) se excluye.
    const size = 96;
    const { image, fill } = canvas(size);
    fill(4, 4, 88, 88, BLACK);
    fill(5, 5, 86, 55, RED);
    fill(5, 62, 86, 29, RED);
    const analysis = analyze(image);
    const whole = evaluatePart(analysis, [at(20, 20, size)], NO_SKIN);
    const cut = evaluatePart(analysis, [at(20, 20, size)], NO_SKIN, [at(40, 75, size)]);
    if (!whole.ok || !cut.ok) throw new Error('deberían ser válidas');
    expect(whole.mask[75 * size + 40]).toBe(1);
    expect(cut.mask[75 * size + 40]).toBe(0);
    expect(cut.mask[20 * size + 20]).toBe(1);
    expect(cut.area).toBeLessThan(whole.area);
    // Un punto que no cae en la parte es un error.
    const outside = evaluatePart(analysis, [at(20, 20, size)], NO_SKIN, [at(1, 1, size)]);
    expect(outside.ok).toBe(false);
  });

  it('erase saca de la parte la región del color del punto y no toca el resto', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(2, 2, 60, 60, RED);
    fill(20, 20, 12, 12, RED_SHADOW);
    const analysis = analyze(image);
    const [x, y] = at(25, 25, size);
    const plain = evaluatePart(analysis, [at(8, 8, size)], NO_SKIN);
    const erased = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, erase: [[x, y, 0.05]] });
    if (!plain.ok || !erased.ok) throw new Error('deberían ser válidas');
    expect(plain.mask[25 * size + 25]).toBe(1);
    expect(erased.mask[25 * size + 25]).toBe(0);
    expect(erased.mask[8 * size + 8]).toBe(1);
    expect(erased.mask[50 * size + 50]).toBe(1);
  });

  it('wand suma la región del color del punto siguiendo su forma, no un círculo', () => {
    // Una L azul pegada a la zona roja: el punto está en un extremo y la varita llega hasta el otro.
    const size = 64;
    const { image, fill } = canvas(size);
    fill(2, 2, 38, 60, RED);
    fill(40, 2, 22, 10, BLUE);
    fill(52, 12, 10, 50, BLUE);
    const analysis = analyze(image);
    const [x, y] = at(44, 6, size);
    const plain = evaluatePart(analysis, [at(8, 8, size)], NO_SKIN);
    const wanded = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, wand: [[x, y, 0.05]] });
    if (!plain.ok || !wanded.ok) throw new Error('deberían ser válidas');
    expect(plain.mask[58 * size + 57]).toBe(0);
    expect(wanded.mask[6 * size + 44]).toBe(1);
    expect(wanded.mask[58 * size + 57]).toBe(1);
  });

  it('limit deja la parte solo adentro del dibujo, aunque el color siga afuera', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(2, 2, 60, 60, RED);
    const analysis = analyze(image);
    const limit = new Uint8Array(size * size);
    for (let row = 0; row < size; row++) for (let column = 0; column < 32; column++) limit[row * size + column] = 1;
    const result = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, limit });
    if (!result.ok) throw new Error('debería ser válida');
    expect(result.mask[20 * size + 10]).toBe(1);
    expect(result.mask[20 * size + 50]).toBe(0);
  });

  it('wand suma lo que cae afuera del dibujo del usuario (limit recorta primero)', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(2, 2, 38, 60, RED);
    fill(40, 2, 22, 22, BLUE);
    const analysis = analyze(image);
    const limit = new Uint8Array(size * size);
    for (let row = 0; row < size; row++) for (let column = 0; column < 40; column++) limit[row * size + column] = 1;
    const [x, y] = at(50, 12, size);
    const plain = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, limit });
    const wanded = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, limit, wand: [[x, y, 0.05]] });
    if (!plain.ok || !wanded.ok) throw new Error('deberían ser válidas');
    expect(plain.mask[12 * size + 50]).toBe(0);
    expect(wanded.mask[12 * size + 50]).toBe(1);
    expect(wanded.mask[30 * size + 10]).toBe(1);
  });

  it('minPiece saca las piezas con menos píxeles que el mínimo y deja las grandes', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(2, 2, 40, 40, RED);
    fill(42, 2, 6, 60, BLUE);
    fill(48, 2, 12, 12, RED);
    const analysis = analyze(image);
    const plain = evaluatePart(analysis, [at(8, 8, size)], NO_SKIN);
    const cleaned = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, minPiece: 500 });
    if (!plain.ok || !cleaned.ok) throw new Error('deberían ser válidas');
    expect(plain.mask[8 * size + 54]).toBe(1);
    expect(cleaned.mask[8 * size + 54]).toBe(0);
    expect(cleaned.mask[20 * size + 20]).toBe(1);
  });

  describe('marcas del usuario', () => {
    /** Una marca (1 = marcado) con un rectángulo. */
    const mark = (size: number, x0: number, y0: number, width: number, height: number) => {
      const result = new Uint8Array(size * size);
      for (let y = y0; y < y0 + height; y++) for (let x = x0; x < x0 + width; x++) result[y * size + x] = 1;
      return result;
    };

    it('add suma la mancha entera de la imagen aunque la marca cubra solo una parte', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      fill(40, 10, 16, 16, BLUE);
      const analysis = analyze(image);
      const plain = evaluatePart(analysis, [at(8, 8, size)], NO_SKIN);
      const added = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, add: mark(size, 44, 14, 6, 6) });
      if (!plain.ok || !added.ok) throw new Error('deberían ser válidas');
      expect(plain.mask[24 * size + 54]).toBe(0);
      expect(added.mask[24 * size + 54]).toBe(1);
      expect(added.mask[50 * size + 10]).toBe(1);
    });

    it('remove saca la mancha marcada con su forma y no toca el resto', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      fill(20, 20, 12, 12, RED_SHADOW);
      const analysis = analyze(image);
      const removed = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, remove: mark(size, 20, 20, 12, 12) });
      if (!removed.ok) throw new Error('debería ser válida');
      expect(removed.mask[25 * size + 25]).toBe(0);
      expect(removed.mask[50 * size + 50]).toBe(1);
    });

    it('exact deja solo lo marcado', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      fill(36, 10, 18, 18, BLUE);
      const analysis = analyze(image);
      const exact = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, exact: true, add: mark(size, 40, 14, 8, 8) });
      if (!exact.ok) throw new Error('debería ser válida');
      expect(exact.mask[20 * size + 45]).toBe(1);
      expect(exact.mask[50 * size + 10]).toBe(0);
    });

    it('una mancha que pide add no la saca el voto de remove, pero sí lo pintado adentro del trazo', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      fill(40, 10, 16, 16, BLUE);
      const analysis = analyze(image);
      const result = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, add: mark(size, 44, 14, 6, 6), remove: mark(size, 50, 20, 4, 4) });
      if (!result.ok) throw new Error('debería ser válida');
      expect(result.mask[21 * size + 47]).toBe(1);
      expect(result.mask[21 * size + 51]).toBe(0);
      expect(result.mask[12 * size + 42]).toBe(1);
    });

    it('loose solo pinta las manchas votadas del tono de la parte y no se lleva el parche más cubierto', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      fill(10, 10, 10, 10, RED_SHADOW);
      fill(40, 10, 10, 10, BLUE);
      const analysis = analyze(image);
      const loose = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, exact: true, loose: true, add: mark(size, 8, 8, 44, 14) });
      const tight = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, exact: true, add: mark(size, 8, 8, 44, 14) });
      if (!loose.ok || !tight.ok) throw new Error('deberían ser válidas');
      expect(loose.mask[15 * size + 15]).toBe(1);
      expect(loose.mask[15 * size + 45]).toBe(0);
      expect(loose.mask[50 * size + 50]).toBe(0);
      expect(tight.mask[15 * size + 45]).toBe(1);
    });

    it('drop saca la mancha entera bajo el punto, siguiendo su forma', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      fill(20, 20, 12, 12, RED_SHADOW);
      const analysis = analyze(image);
      const dropped = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, drop: [at(25, 25, size)] });
      if (!dropped.ok) throw new Error('debería ser válida');
      expect(dropped.mask[22 * size + 22]).toBe(0);
      expect(dropped.mask[29 * size + 29]).toBe(0);
      expect(dropped.mask[50 * size + 50]).toBe(1);
    });
    it('tone pinta de una marca de énfasis solo lo del color de la parte (con su sombra), aunque encierre otra cosa', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      fill(48, 6, 10, 4, RED_SHADOW);
      fill(40, 10, 16, 16, BLUE);
      const analysis = analyze(image);
      // El dibujo deja la parte en la mitad izquierda; la marca pide un pedazo de la derecha.
      const limit = new Uint8Array(size * size);
      for (let row = 0; row < size; row++) for (let column = 0; column < 32; column++) limit[row * size + column] = 1;
      const result = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, limit, add: mark(size, 36, 6, 20, 10), tone: 0.08 });
      if (!result.ok) throw new Error('debería ser válida');
      expect(result.mask[7 * size + 37]).toBe(1);
      expect(result.mask[7 * size + 51]).toBe(1);
      expect(result.mask[13 * size + 47]).toBe(0);
      expect(result.mask[45 * size + 50]).toBe(0);
      expect(result.mask[20 * size + 10]).toBe(1);
    });

    it('literal mete la marca píxel por píxel, sin llevarse el parche entero', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      const analysis = analyze(image);
      const result = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, exact: true, literal: true, add: mark(size, 10, 10, 20, 20) });
      if (!result.ok) throw new Error('debería ser válida');
      expect(result.mask[20 * size + 20]).toBe(1);
      expect(result.mask[50 * size + 50]).toBe(0);
    });

    it('las capas de una marca votan por separado: dos trazos que se tocan no se juntan en uno', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 30, 60, RED);
      fill(32, 2, 30, 60, ORANGE_GI);
      const analysis = analyze(image);
      const patches = patchesOf(analysis);
      // Un trazo en la zona roja y otro, pegado, en la naranja; `layer` es la capa del segundo.
      const strokes = (layer: number) => {
        const result = mark(size, 26, 10, 6, 10);
        for (let y = 10; y < 20; y++) for (let x = 32; x < 38; x++) result[y * size + x] = layer;
        return result;
      };
      const joined = votePatches(patches, strokes(1), analysis);
      const layered = votePatches(patches, strokes(2), analysis);
      expect(joined[15 * size + 28]).toBe(1);
      expect(joined[15 * size + 34]).toBe(0);
      expect(layered[15 * size + 28]).toBe(1);
      expect(layered[15 * size + 34]).toBe(1);
    });

    it('loadMark lee cada gris como una capa (255 la primera, 235 la segunda, 215 la tercera)', async () => {
      const directory = await mkdtemp(path.join(tmpdir(), 'color-marca-'));
      try {
        const data = new Uint8Array(512 * 512);
        data[10 * 512 + 10] = 255;
        data[20 * 512 + 20] = 235;
        data[30 * 512 + 30] = 215;
        const file = path.join(directory, 'marca.png');
        await sharp(Buffer.from(data), { raw: { width: 512, height: 512, channels: 1 } }).png().toFile(file);
        const loaded = await loadMark(file);
        expect([loaded[10 * 512 + 10], loaded[20 * 512 + 20], loaded[30 * 512 + 30], loaded[0]]).toEqual([1, 2, 3, 0]);
      } finally {
        await rm(directory, { recursive: true, force: true, maxRetries: 5 });
      }
    });

    it('peel saca al final la banda del punto, aunque una marca la haya pedido', () => {
      const size = 64;
      const { image, fill } = canvas(size);
      fill(2, 2, 60, 60, RED);
      fill(40, 10, 16, 16, BLUE);
      const analysis = analyze(image);
      const add = mark(size, 44, 14, 6, 6);
      const [x, y] = at(47, 17, size);
      const added = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, add });
      const peeled = evaluatePart(analysis, [at(8, 8, size)], { ...NO_SKIN, add, peel: [[x, y, 0.05]] });
      if (!added.ok || !peeled.ok) throw new Error('deberían ser válidas');
      expect(added.mask[22 * size + 52]).toBe(1);
      expect(peeled.mask[22 * size + 52]).toBe(0);
      expect(peeled.mask[50 * size + 10]).toBe(1);
    });
  });

  it('una semilla sobre el contorno busca la zona más cercana', () => {
    const { image, size } = figure();
    const analysis = analyze(image);
    expect(regionAtSeed(analysis, at(6, 20, size))).toBe(regionAtSeed(analysis, at(12, 20, size)));
  });
});

describe('validaciones', () => {
  function withParts(extra: (fill: ReturnType<typeof canvas>['fill']) => void) {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(7, 7, 50, 50, RED);
    extra(fill);
    return { analysis: analyze(image), size };
  }

  it('rechaza una parte negra ancha', () => {
    const { analysis, size } = withParts((fill) => fill(10, 10, 20, 20, BLACK));
    const result = evaluatePart(analysis, [at(20, 20, size)], NO_SKIN);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join()).toMatch(/negra o casi negra/);
  });

  it('rechaza una parte gris oscura si el personaje tiene otra parte de color', () => {
    const { analysis, size } = withParts((fill) => fill(10, 10, 20, 20, DARK_GRAY));
    const result = evaluatePart(analysis, [at(20, 20, size)], NO_SKIN);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join()).toMatch(/es gris .* otra parte de color/);
  });

  it('acepta una parte gris si el personaje no tiene ninguna de color', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(7, 7, 50, 50, [200, 200, 200]);
    fill(10, 10, 20, 20, DARK_GRAY);
    const result = evaluatePart(analyze(image), [at(40, 40, size)], NO_SKIN);
    expect(result.ok).toBe(true);
  });

  it('rechaza una parte diminuta', () => {
    const { analysis, size } = withParts((fill) => fill(20, 20, 6, 6, GREEN));
    const result = evaluatePart(analysis, [at(22, 22, size)], NO_SKIN);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join()).toMatch(/cubre solo el .* de la figura/);
  });

  it('rechaza una semilla fuera de la figura', () => {
    const { analysis, size } = withParts(() => {});
    const result = evaluatePart(analysis, [at(2, 2, size)], NO_SKIN);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join()).toMatch(/fuera de la figura/);
  });

  it('distingue el negro puro de un oscuro con tinte', () => {
    expect(isPureBlack(rgbToOklab(29, 30, 33))).toBe(true);
    expect(isPureBlack(rgbToOklab(19, 30, 63))).toBe(false);
  });
});

describe('corte en las líneas', () => {
  it('saca lo claro del otro lado de un trazo y deja lo pegado a la parte y lo pedido', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(8, 8, 24, 48, RED);
    fill(32, 8, 2, 48, BLACK);
    fill(34, 8, 22, 48, [250, 250, 250]);
    fill(8, 7, 24, 1, [250, 250, 250]);
    const analysis = analyze(image);
    const mask = new Uint8Array(size * size);
    for (let y = 8; y < 56; y++) for (let x = 8; x < 35; x++) mask[y * size + x] = 1;
    for (let x = 8; x < 32; x++) mask[7 * size + x] = 1;
    mask[20 * size + 36] = 1;
    const forced = new Uint8Array(size * size);
    forced[20 * size + 36] = 1;
    const result = stopAtLines(analysis, [regionAtSeed(analysis, at(20, 30, size))], mask, forced);
    const value = (x: number, y: number) => result[y * size + x];
    // La parte, el trazo, el blanco del otro lado, el blanco pegado sin trazo en el medio y el píxel pedido.
    expect([value(20, 30), value(32, 30), value(34, 30), value(20, 7), value(36, 20)]).toEqual([1, 1, 0, 1, 1]);
  });

  it('con `lines` los trazos quedan sin pintar aunque los pida una marca, y `linesGrow` los ensancha', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(8, 8, 48, 48, RED);
    fill(30, 8, 2, 48, BLACK);
    const analysis = analyze(image);
    const add = new Uint8Array(size * size);
    for (let y = 8; y < 56; y++) for (let x = 8; x < 56; x++) add[y * size + x] = 1;
    const options = { ...NO_SKIN, exact: true, literal: true, add, lines: 0.3 } as const;
    const values = (linesGrow?: number) => {
      const result = evaluatePart(analysis, [at(20, 30, size)], { ...options, linesGrow });
      if (!result.ok) throw new Error(result.problems.join('; '));
      return [20, 29, 30, 31, 32, 40].map((x) => result.mask[30 * size + x]);
    };
    expect(values()).toEqual([1, 1, 0, 0, 1, 1]);
    expect(values(1)).toEqual([1, 0, 0, 0, 0, 1]);
  });

  it('con `thinLines` sale el centro de un trazo fino aunque no llegue a ser oscuro, y no una zona ancha del mismo tono', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(8, 8, 48, 48, RED);
    // Un trazo de un píxel y, aparte, una franja ancha con el mismo tono oscuro (una sombra).
    fill(30, 8, 1, 48, RED_SHADOW);
    fill(42, 8, 10, 48, RED_SHADOW);
    const analysis = analyze(image);
    const add = new Uint8Array(size * size);
    for (let y = 8; y < 56; y++) for (let x = 8; x < 56; x++) add[y * size + x] = 1;
    const result = evaluatePart(analysis, [at(20, 30, size)], { ...NO_SKIN, exact: true, literal: true, add, thinLines: { contrast: 0.08, below: 0.6 } });
    if (!result.ok) throw new Error(result.problems.join('; '));
    expect([20, 29, 30, 31, 46].map((x) => result.mask[30 * size + x])).toEqual([1, 1, 0, 1, 1]);
  });

  it('con `tight` la máscara no suma el píxel de margen', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(8, 8, 48, 48, RED);
    const analysis = analyze(image);
    const add = new Uint8Array(size * size);
    for (let y = 20; y < 40; y++) for (let x = 20; x < 40; x++) add[y * size + x] = 1;
    const edge = (tight?: boolean) => {
      const result = evaluatePart(analysis, [at(30, 30, size)], { ...NO_SKIN, exact: true, literal: true, add, tight });
      if (!result.ok) throw new Error(result.problems.join('; '));
      return [19, 20, 39, 40].map((x) => result.mask[30 * size + x]);
    };
    expect(edge()).toEqual([1, 1, 1, 1]);
    expect(edge(true)).toEqual([0, 1, 1, 0]);
  });
});

describe('propuesta', () => {
  it('propone la zona de color más grande', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(7, 7, 50, 50, RED);
    fill(10, 10, 12, 12, BLUE);
    const analysis = analyze(image);
    const proposal = propose(analysis, NO_SKIN);
    expect(proposal).not.toBeNull();
    const result = evaluatePart(analysis, [proposal!.seed], NO_SKIN);
    if (!result.ok) throw new Error('la propuesta debería ser válida');
    expect(result.answer).toBe('#dc3c3c');
  });

  it('con excludeSkin salta la piel y propone el naranja saturado', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(7, 7, 50, 30, SKIN_TONE);
    fill(7, 37, 50, 20, ORANGE_GI);
    expect(isSkin(rgbToOklab(...SKIN_TONE))).toBe(true);
    expect(isSkin(rgbToOklab(...ORANGE_GI))).toBe(false);
    const analysis = analyze(image);
    const pick = (excludeSkin: boolean) => {
      const proposal = propose(analysis, { excludeSkin });
      const result = evaluatePart(analysis, [proposal!.seed], { excludeSkin });
      if (!result.ok) throw new Error('la propuesta debería ser válida');
      return result.answer;
    };
    expect(pick(false)).toBe('#f1cab0');
    expect(pick(true)).toBe('#e68c02');
  });

  it('no propone nada si solo hay negro', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(7, 7, 50, 50, BLACK);
    expect(propose(analyze(image), NO_SKIN)).toBeNull();
  });

  it('es determinista', () => {
    const size = 64;
    const { image, fill } = canvas(size);
    fill(7, 7, 50, 50, RED);
    fill(10, 10, 12, 12, BLUE);
    fill(30, 30, 20, 10, GREEN);
    expect(propose(analyze(image), NO_SKIN)).toEqual(propose(analyze(image), NO_SKIN));
  });
});

describe('máscara PNG', () => {
  it('es un PNG de 1 bit que se lee igual', async () => {
    const width = 20;
    const height = 9;
    const mask = new Uint8Array(width * height).map((_, index) => (index % 7 === 0 ? 1 : 0));
    const png = encodeMask(mask, width, height);
    const meta = await sharp(png).metadata();
    expect(meta.width).toBe(width);
    expect(meta.height).toBe(height);
    expect(meta.channels).toBe(1);
    const { data } = await sharp(png).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
    expect(Array.from(data, (value) => (value > 127 ? 1 : 0))).toEqual(Array.from(mask));
  });
});

describe('--dry-run', () => {
  let root = '';
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  async function snapshot(directory: string): Promise<string[]> {
    const lines: string[] = [];
    for (const entry of await readdir(directory, { withFileTypes: true, recursive: true })) {
      const full = path.join(entry.parentPath, entry.name);
      const info = await stat(full);
      lines.push(`${path.relative(directory, full)}|${info.isFile() ? info.size : 'dir'}|${info.mtimeMs}`);
    }
    return lines.sort();
  }

  it('mide las propuestas sin escribir ningún archivo', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'color-'));
    const franchise = 'pokemon';
    await mkdir(path.join(root, 'data', franchise, 'source'), { recursive: true });
    await mkdir(path.join(root, 'public', 'img', franchise), { recursive: true });
    const entities = [
      { id: 'uno', name: { es: 'Uno' }, image: `${franchise}/uno` },
      { id: 'dos', name: { es: 'Dos' }, image: `${franchise}/dos` },
    ];
    await writeFile(path.join(root, 'data', franchise, 'entities.json'), JSON.stringify(entities));
    for (const [id, color] of [['uno', RED], ['dos', BLUE]] as const) {
      const { image, fill } = canvas(512);
      fill(100, 100, 300, 300, color);
      await sharp(Buffer.from(image.data), { raw: { width: 512, height: 512, channels: 4 } })
        .webp({ lossless: true })
        .toFile(path.join(root, 'public', 'img', franchise, `${id}-512.webp`));
    }
    const before = await snapshot(root);
    const lines: string[] = [];
    await run(root, [franchise, '--propose', '--dry-run'], (line) => lines.push(line));
    expect(await snapshot(root)).toEqual(before);
    expect(lines.join('\n')).toMatch(/Propuestas: 2 válidas de 2 entidades sin parte \(100,0 %\)/);

    // Sin --dry-run sí escribe la fuente, el generado y las máscaras.
    await run(root, [franchise, '--propose'], () => {});
    const source = JSON.parse(await readFile(path.join(root, 'data', franchise, 'source', 'color.json'), 'utf8'));
    expect(source.map((entry: { id: string }) => entry.id)).toEqual(['uno-cuerpo', 'dos-cuerpo']);
    const parts = JSON.parse(await readFile(path.join(root, 'data', franchise, 'color.json'), 'utf8'));
    expect(parts).toHaveLength(2);
  }, 30000);
});
