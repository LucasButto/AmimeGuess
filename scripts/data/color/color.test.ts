import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../color.ts';
import { rgbToOklab, chroma } from './oklab.ts';
import { encodeMask } from './png.ts';
import { evaluatePart, isPureBlack, isSkin, propose } from './rules.ts';
import { analyze, mergeCenters, regionAtSeed, type RgbaImage } from './segment.ts';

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

  it('la máscara suma el contorno fino que la rodea como margen', () => {
    const { image, size } = figure();
    const result = evaluatePart(analyze(image), [at(12, 12, size)], NO_SKIN);
    if (!result.ok) throw new Error('debería ser válida');
    expect(result.mask[6 * size + 20]).toBe(1);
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
