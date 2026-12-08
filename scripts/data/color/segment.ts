// Segmentación del modo Color (SPEC "Modo Color"): agrupa los colores de una imagen con fondo transparente,
// fusiona los grupos que son luz y sombra del mismo color y arma la máscara de una parte desde sus semillas.
// Es el algoritmo de docs/color/segmentar-prototipo.py, con un cambio: solo los trazos finos cuentan como
// contorno, así una zona oscura ancha (un pelo oscuro con tinte) sigue siendo candidata.
//
// Todo es puro y determinista: la misma imagen y los mismos parámetros dan siempre el mismo resultado.

import { CONTAIN, DARK, DOMINANT, MERGE, MERGE_FINE, MERGE_STRICT, RULES, SEGMENT } from './config.ts';
import { chroma, hueDistance, hue, rgbToOklab, type Lab } from './oklab.ts';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  /** RGBA, 4 bytes por píxel. */
  readonly data: Uint8Array;
}

export interface SegmentOptions {
  readonly k?: number;
  readonly hue?: number;
  /** Separación fina de los grises (`MERGE_FINE`): para personajes con dos partes casi grises, como el cuerpo y las vendas de Hitmonlee. */
  readonly fine?: boolean | 'strict';
}

export interface Region {
  /** Índice del grupo de color (después de fusionar). */
  readonly group: number;
  /** 1 donde está la zona. */
  readonly mask: Uint8Array;
  /** Píxeles de la zona. */
  readonly pixels: number;
  /** Color de la zona: mediana por canal de los píxeles con brillo de percentil 40 o más. */
  readonly color: readonly [number, number, number];
  /** OKLab de `color`. */
  readonly lab: Lab;
  /** Croma mediano de los píxeles de la zona. */
  readonly chroma: number;
}

export interface Analysis {
  readonly width: number;
  readonly height: number;
  /** 1 en la figura (alfa mayor que `SEGMENT.figureAlpha`). */
  readonly figure: Uint8Array;
  readonly figurePixels: number;
  /** 1 en los píxeles que entraron en el agrupamiento (sólidos y sin contorno). */
  readonly valid: Uint8Array;
  readonly validPixels: number;
  /** Grupo de cada píxel válido, o -1. */
  readonly labels: Int16Array;
  /** Zona de cada píxel (índice en `regions`), o -1. Si dos zonas se tocan, gana la más grande. */
  readonly regionMap: Int16Array;
  /** Zonas de mayor a menor. */
  readonly regions: readonly Region[];
  readonly alpha: Uint8Array;
  readonly data: Uint8Array;
  /** Brillo OKLab de cada píxel. */
  readonly lightness: Float32Array;
  /** Croma OKLab de cada píxel. */
  readonly chromaMap: Float32Array;
}

// --- Morfología con la cruz de 4 vecinos (la estructura por defecto de scipy) -------------------------------

export function erode(mask: Uint8Array, width: number, height: number, iterations = 1): Uint8Array {
  let current = mask;
  for (let step = 0; step < iterations; step++) {
    const next = new Uint8Array(current.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (current[index] === 0) continue;
        // Fuera de la imagen cuenta como 0, como en scipy.
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) continue;
        if (current[index - 1] && current[index + 1] && current[index - width] && current[index + width]) next[index] = 1;
      }
    }
    current = next;
  }
  return current;
}

export function dilate(mask: Uint8Array, width: number, height: number, iterations = 1): Uint8Array {
  let current = mask;
  for (let step = 0; step < iterations; step++) {
    const next = new Uint8Array(current.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        if (
          current[index] ||
          (x > 0 && current[index - 1]) ||
          (x < width - 1 && current[index + 1]) ||
          (y > 0 && current[index - width]) ||
          (y < height - 1 && current[index + width])
        ) {
          next[index] = 1;
        }
      }
    }
    current = next;
  }
  return current;
}

export function open(mask: Uint8Array, width: number, height: number, iterations = 1): Uint8Array {
  return dilate(erode(mask, width, height, iterations), width, height, iterations);
}

export function close(mask: Uint8Array, width: number, height: number, iterations = 1): Uint8Array {
  return erode(dilate(mask, width, height, iterations), width, height, iterations);
}

/** Piezas conexas (4 vecinos): la etiqueta de cada píxel (0 = afuera) y el tamaño de cada pieza. */
export function components(mask: Uint8Array, width: number, height: number): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(mask.length);
  const stack = new Int32Array(mask.length);
  const sizes: number[] = [0];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] === 0 || labels[start] !== 0) continue;
    const label = sizes.length;
    let size = 0;
    let top = 0;
    stack[top++] = start;
    labels[start] = label;
    while (top > 0) {
      const index = stack[--top];
      size++;
      const x = index % width;
      const y = (index - x) / width;
      if (x > 0 && mask[index - 1] && labels[index - 1] === 0) { labels[index - 1] = label; stack[top++] = index - 1; }
      if (x < width - 1 && mask[index + 1] && labels[index + 1] === 0) { labels[index + 1] = label; stack[top++] = index + 1; }
      if (y > 0 && mask[index - width] && labels[index - width] === 0) { labels[index - width] = label; stack[top++] = index - width; }
      if (y < height - 1 && mask[index + width] && labels[index + width] === 0) { labels[index + width] = label; stack[top++] = index + width; }
    }
    sizes.push(size);
  }
  return { labels, sizes };
}

// --- k-means determinista ---------------------------------------------------------------------------------

/** mulberry32: generador con semilla fija para la inicialización del k-means. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nearest(points: Float64Array, offset: number, centers: Float64Array, k: number): number {
  let best = 0;
  let bestDistance = Infinity;
  for (let center = 0; center < k; center++) {
    const d0 = points[offset] - centers[center * 3];
    const d1 = points[offset + 1] - centers[center * 3 + 1];
    const d2 = points[offset + 2] - centers[center * 3 + 2];
    const distance = d0 * d0 + d1 * d1 + d2 * d2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = center;
    }
  }
  return best;
}

/** k-means con inicialización k-means++ sembrada. `points` tiene 3 valores por punto. Devuelve los centros. */
export function kmeans(points: Float64Array, k: number, seed: number, maxIterations = 50): Float64Array {
  const count = points.length / 3;
  const clusters = Math.min(k, count);
  const centers = new Float64Array(clusters * 3);
  if (clusters === 0) return centers;
  const random = seededRandom(seed);
  const first = Math.floor(random() * count);
  centers.set(points.subarray(first * 3, first * 3 + 3), 0);
  const closest = new Float64Array(count).fill(Infinity);
  for (let chosen = 1; chosen < clusters; chosen++) {
    let total = 0;
    const last = (chosen - 1) * 3;
    for (let point = 0; point < count; point++) {
      const d0 = points[point * 3] - centers[last];
      const d1 = points[point * 3 + 1] - centers[last + 1];
      const d2 = points[point * 3 + 2] - centers[last + 2];
      const distance = d0 * d0 + d1 * d1 + d2 * d2;
      if (distance < closest[point]) closest[point] = distance;
      total += closest[point];
    }
    let target = random() * total;
    let pick = count - 1;
    for (let point = 0; point < count; point++) {
      target -= closest[point];
      if (target <= 0) {
        pick = point;
        break;
      }
    }
    centers.set(points.subarray(pick * 3, pick * 3 + 3), chosen * 3);
  }
  const assignment = new Int32Array(count).fill(-1);
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let changed = 0;
    for (let point = 0; point < count; point++) {
      const center = nearest(points, point * 3, centers, clusters);
      if (center !== assignment[point]) {
        assignment[point] = center;
        changed++;
      }
    }
    if (changed === 0) break;
    const sums = new Float64Array(clusters * 3);
    const sizes = new Int32Array(clusters);
    for (let point = 0; point < count; point++) {
      const center = assignment[point];
      sizes[center]++;
      sums[center * 3] += points[point * 3];
      sums[center * 3 + 1] += points[point * 3 + 1];
      sums[center * 3 + 2] += points[point * 3 + 2];
    }
    // Un centro que se quedó sin puntos conserva su lugar.
    for (let center = 0; center < clusters; center++) {
      if (sizes[center] === 0) continue;
      for (let axis = 0; axis < 3; axis++) centers[center * 3 + axis] = sums[center * 3 + axis] / sizes[center];
    }
  }
  return centers;
}

// --- Fusión de grupos -------------------------------------------------------------------------------------

/**
 * Agrupa los centros (en OKLab, sin pesos) que son el mismo color con distinta luz, con las reglas de `MERGE` y el
 * umbral de tono `hueThreshold`. Devuelve el grupo de cada centro, numerados por orden de aparición.
 */
export function mergeCenters(centers: readonly Lab[], hueThreshold: number, merge: { readonly colored: number; readonly lightness: number; readonly chroma: number; readonly grayLightness: number } = MERGE): number[] {
  const parent = centers.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    return root;
  };
  for (let i = 0; i < centers.length; i++) {
    for (let j = i + 1; j < centers.length; j++) {
      const ci = chroma(centers[i]);
      const cj = chroma(centers[j]);
      const dl = Math.abs(centers[i].L - centers[j].L);
      let same: boolean;
      if (Math.min(ci, cj) > merge.colored) {
        same = hueDistance(hue(centers[i]), hue(centers[j])) < hueThreshold && dl < merge.lightness && Math.abs(ci - cj) < merge.chroma;
      } else {
        same = Math.max(ci, cj) < merge.colored && dl < merge.grayLightness;
      }
      if (same) parent[find(j)] = find(i);
    }
  }
  const order = new Map<number, number>();
  return centers.map((_, index) => {
    const root = find(index);
    if (!order.has(root)) order.set(root, order.size);
    return order.get(root)!;
  });
}

// --- Color de una zona ------------------------------------------------------------------------------------

export function median(values: number[]): number {
  values.sort((first, second) => first - second);
  const middle = values.length >> 1;
  return values.length % 2 === 1 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

/**
 * Color correcto de una zona: la mediana por canal de los píxeles con brillo OKLab de percentil 40 o más (el tono
 * base, no la sombra). `lightness` es el brillo OKLab de cada píxel de la imagen.
 */
export function zoneColor(mask: Uint8Array, data: Uint8Array, lightness: Float32Array): [number, number, number] {
  const values: number[] = [];
  for (let index = 0; index < mask.length; index++) if (mask[index]) values.push(lightness[index]);
  if (values.length === 0) return [0, 0, 0];
  const sorted = Float32Array.from(values).sort();
  const cut = sorted[Math.floor(0.4 * (sorted.length - 1))];
  const channels: [number[], number[], number[]] = [[], [], []];
  for (let index = 0; index < mask.length; index++) {
    if (!mask[index] || lightness[index] < cut) continue;
    channels[0].push(data[index * 4]);
    channels[1].push(data[index * 4 + 1]);
    channels[2].push(data[index * 4 + 2]);
  }
  return channels.map((channel) => Math.round(median(channel))) as [number, number, number];
}

/**
 * Color predominante de una máscara (el que más hay, no el de las sombras ni el de los brillos). Histograma del brillo
 * OKLab en casillas de `DOMINANT.L` (dentro de una parte el tono casi no cambia). Las ilustraciones pintan cada color en
 * dos tonos planos, luz y sombra, y la sombra a veces ocupa más: entre los picos (casillas con más píxeles que sus dos
 * vecinas) cuyo puntaje, la casilla más sus vecinas, llega a `DOMINANT.peak` del más alto, se elige el más claro. Así
 * gana el tono de luz y no un brillo chico ni la sombra. Devuelve la mediana RGB de los píxeles de ese pico y sus dos
 * casillas vecinas. Cuenta solo los píxeles válidos (sin contornos ni bordes con alfa parcial) si la máscara tiene alguno.
 */
export function dominantColor(mask: Uint8Array, data: Uint8Array, valid?: Uint8Array): [number, number, number] {
  const useValid = valid !== undefined && mask.some((value, index) => value && valid[index]);
  const bins = Math.ceil(1 / DOMINANT.L) + 1;
  const counts = new Array<number>(bins).fill(0);
  const pixels: number[] = [];
  const binOf: number[] = [];
  for (let index = 0; index < mask.length; index++) {
    if (!mask[index] || (useValid && !valid[index])) continue;
    const bin = Math.min(bins - 1, Math.max(0, Math.floor(rgbToOklab(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]).L / DOMINANT.L)));
    counts[bin]++;
    pixels.push(index);
    binOf.push(bin);
  }
  if (pixels.length === 0) return [0, 0, 0];
  const at = (bin: number) => (bin >= 0 && bin < bins ? counts[bin] : 0);
  const score = (bin: number) => at(bin - 1) + at(bin) + at(bin + 1);
  let top = 0;
  for (let bin = 0; bin < bins; bin++) top = Math.max(top, score(bin));
  let best = -1;
  for (let bin = 0; bin < bins; bin++) {
    if (counts[bin] === 0 || counts[bin] < at(bin - 1) || counts[bin] < at(bin + 1)) continue;
    if (score(bin) < DOMINANT.peak * top) continue;
    best = bin; // de menor a mayor brillo: queda el pico válido más claro
  }
  const channels: [number[], number[], number[]] = [[], [], []];
  binOf.forEach((bin, i) => {
    if (Math.abs(bin - best) > 1) return;
    const index = pixels[i];
    channels[0].push(data[index * 4]);
    channels[1].push(data[index * 4 + 1]);
    channels[2].push(data[index * 4 + 2]);
  });
  return channels.map((channel) => Math.round(median(channel))) as [number, number, number];
}

// --- Análisis de una imagen -------------------------------------------------------------------------------

/** Pesos del k-means: el brillo pesa menos, así la sombra y la luz de un mismo color caen juntas. */
const WEIGHTS = [0.6, 1.6, 1.6] as const;

export function analyze(image: RgbaImage, options: SegmentOptions = {}): Analysis {
  const { width, height, data } = image;
  const total = width * height;
  const k = options.k ?? SEGMENT.k;
  const hueThreshold = options.hue ?? SEGMENT.hue;

  const alpha = new Uint8Array(total);
  const L = new Float32Array(total);
  const A = new Float32Array(total);
  const B = new Float32Array(total);
  const figure = new Uint8Array(total);
  const solid = new Uint8Array(total);
  const dark = new Uint8Array(total);
  let figurePixels = 0;
  for (let index = 0; index < total; index++) {
    const a = data[index * 4 + 3];
    alpha[index] = a;
    const lab = rgbToOklab(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]);
    L[index] = lab.L;
    A[index] = lab.a;
    B[index] = lab.b;
    if (a > SEGMENT.figureAlpha) {
      figure[index] = 1;
      figurePixels++;
    }
    if (a > SEGMENT.solidAlpha) {
      solid[index] = 1;
      if (lab.L < DARK.L && Math.hypot(lab.a, lab.b) < DARK.C) dark[index] = 1;
    }
  }

  // Contorno: los trazos oscuros finos, los que desaparecen con una apertura. Una zona oscura ancha queda.
  const wide = open(dark, width, height, SEGMENT.strokeRadius);
  const valid = new Uint8Array(total);
  let validPixels = 0;
  for (let index = 0; index < total; index++) {
    if (solid[index] && !(dark[index] && !wide[index])) {
      valid[index] = 1;
      validPixels++;
    }
  }

  // k-means sobre uno de cada `stride` píxeles válidos.
  const sample: number[] = [];
  let seen = 0;
  for (let index = 0; index < total; index++) {
    if (!valid[index]) continue;
    if (seen++ % SEGMENT.stride === 0) sample.push(L[index] * WEIGHTS[0], A[index] * WEIGHTS[1], B[index] * WEIGHTS[2]);
  }
  const centers = kmeans(Float64Array.from(sample), k, SEGMENT.seed);
  const clusters = centers.length / 3;
  const point = new Float64Array(3);
  const clusterOf = new Int16Array(total).fill(-1);
  for (let index = 0; index < total; index++) {
    if (!valid[index]) continue;
    point[0] = L[index] * WEIGHTS[0];
    point[1] = A[index] * WEIGHTS[1];
    point[2] = B[index] * WEIGHTS[2];
    clusterOf[index] = nearest(point, 0, centers, clusters);
  }

  const groupOf = mergeCenters(
    Array.from({ length: clusters }, (_, center) => ({
      L: centers[center * 3] / WEIGHTS[0],
      a: centers[center * 3 + 1] / WEIGHTS[1],
      b: centers[center * 3 + 2] / WEIGHTS[2],
    })),
    hueThreshold,
    options.fine === 'strict' ? MERGE_STRICT : options.fine ? MERGE_FINE : MERGE,
  );
  const labels = new Int16Array(total).fill(-1);
  for (let index = 0; index < total; index++) if (clusterOf[index] >= 0) labels[index] = groupOf[clusterOf[index]];
  const groups = groupOf.length === 0 ? 0 : Math.max(...groupOf) + 1;

  const regions: Region[] = [];
  for (let group = 0; group < groups; group++) {
    let mask: Uint8Array = new Uint8Array(total);
    for (let index = 0; index < total; index++) if (labels[index] === group) mask[index] = 1;
    mask = close(open(mask, width, height, 1), width, height, 2);
    for (let index = 0; index < total; index++) if (!valid[index]) mask[index] = 0;
    const { labels: pieces, sizes } = components(mask, width, height);
    const keep = sizes.map((size) => size >= SEGMENT.minPiece * validPixels);
    let pixels = 0;
    for (let index = 0; index < total; index++) {
      if (mask[index] && keep[pieces[index]]) pixels++;
      else mask[index] = 0;
    }
    if (pixels < SEGMENT.minRegion * validPixels) continue;
    const color = zoneColor(mask, data, L);
    const chromas: number[] = [];
    for (let index = 0; index < total; index++) if (mask[index]) chromas.push(Math.hypot(A[index], B[index]));
    regions.push({ group, mask, pixels, color, lab: rgbToOklab(...color), chroma: median(chromas) });
  }
  regions.sort((first, second) => second.pixels - first.pixels || first.group - second.group);

  const regionMap = new Int16Array(total).fill(-1);
  regions.forEach((region, regionIndex) => {
    for (let index = 0; index < total; index++) if (region.mask[index] && regionMap[index] === -1) regionMap[index] = regionIndex;
  });

  const chromaMap = new Float32Array(total);
  for (let index = 0; index < total; index++) chromaMap[index] = Math.hypot(A[index], B[index]);
  return { width, height, figure, figurePixels, valid, validPixels, labels, regionMap, regions, alpha, data, lightness: L, chromaMap };
}

// --- Semillas y máscara -----------------------------------------------------------------------------------

/** Píxel de una semilla normalizada `[x, y]`. */
export function seedPixel(seed: readonly [number, number], width: number, height: number): { x: number; y: number } {
  return {
    x: Math.min(width - 1, Math.max(0, Math.floor(seed[0] * width))),
    y: Math.min(height - 1, Math.max(0, Math.floor(seed[1] * height))),
  };
}

/** Hasta cuántos píxeles de distancia busca una semilla que cayó sobre un contorno. */
const SEED_REACH = 6;

/**
 * Zona que elige una semilla: la del píxel, o la más cercana a menos de `SEED_REACH` píxeles si la semilla cayó
 * sobre un trazo. -1 si no hay ninguna.
 */
export function regionAtSeed(analysis: Analysis, seed: readonly [number, number]): number {
  const { width, height, regionMap } = analysis;
  const { x, y } = seedPixel(seed, width, height);
  if (regionMap[y * width + x] >= 0) return regionMap[y * width + x];
  let best = -1;
  let bestDistance = Infinity;
  for (let dy = -SEED_REACH; dy <= SEED_REACH; dy++) {
    for (let dx = -SEED_REACH; dx <= SEED_REACH; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const distance = dx * dx + dy * dy;
      if (distance > SEED_REACH * SEED_REACH || distance >= bestDistance) continue;
      const region = regionMap[ny * width + nx];
      if (region >= 0) {
        best = region;
        bestDistance = distance;
      }
    }
  }
  return best;
}

/**
 * Máscara de una parte: la unión de las zonas elegidas (con sus piezas chicas, ver `coreMask`) más `margin` píxeles
 * sobre el borde suavizado (los píxeles del contorno y del borde con alfa parcial), sin entrar en otra zona.
 */
export function buildMask(
  analysis: Analysis,
  chosen: readonly number[],
  margin: number = SEGMENT.margin,
  core: Uint8Array = coreMask(analysis, chosen),
  blocked?: Uint8Array,
): Uint8Array {
  const { width, height, regionMap, alpha, valid, lightness, data, regions } = analysis;
  const selected = new Set(chosen);
  const colors = chosen.map((region) => regions[region].lab);
  const near = (index: number) => {
    const lab = rgbToOklab(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]);
    return colors.some((color) => Math.hypot(lab.L - color.L, lab.a - color.a, lab.b - color.b) <= SEGMENT.marginDistance);
  };
  const grown = dilate(core, width, height, margin);
  const result = new Uint8Array(core.length);
  for (let index = 0; index < core.length; index++) {
    if (core[index]) result[index] = 1;
    else if (!grown[index] || blocked?.[index] || alpha[index] === 0) continue;
    else if (selected.has(regionMap[index])) result[index] = 1;
    // El margen suma el borde suave de la silueta y los píxeles claros de transición, pero no los trazos oscuros (contornos,
    // pupilas, ojos cerrados) ni los píxeles de otro color que quedaron sin zona (el blanco de un ojo): pintados seguirían
    // casi negros, y así un ojo chico no queda tapado.
    else if (regionMap[index] === -1 && !valid[index] && lightness[index] >= DARK.L) result[index] = 1;
    // Los píxeles sin zona casi del color de la parte (la transición clara junto al contorno de un cuerpo pálido) sí entran.
    else if (regionMap[index] === -1 && near(index)) result[index] = 1;
  }
  return result;
}

/**
 * Saca de la máscara lo que quedó del otro lado de una línea. El cierre de las zonas y el margen saltan los contornos finos
 * y pintan el brillo pegado a ellos, que es de otro color. Se queda lo que es del color de la parte, lo que la entrada
 * pidió (`forced`: marcas, varita, relleno) y lo que se alcanza desde ahí sin atravesar un píxel oscuro (en diagonal, solo
 * si uno de los dos píxeles del codo es claro). Solo saca píxeles claros.
 */
export function stopAtLines(analysis: Analysis, chosen: readonly number[], mask: Uint8Array, forced: Uint8Array): Uint8Array {
  const { width, height, alpha, lightness, data, regions } = analysis;
  const colors = chosen.map((region) => regions[region].lab);
  const line = Math.min(CONTAIN.lineL, Math.min(...colors.map((color) => color.L)) - CONTAIN.lineGap);
  const alike = (index: number) => {
    const lab = rgbToOklab(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]);
    return colors.some((color) => {
      if (Math.hypot(lab.L - color.L, lab.a - color.a, lab.b - color.b) <= CONTAIN.same) return true;
      if (chroma(color) < RULES.minChroma || lab.L < DARK.L) return false;
      return chroma(lab) >= CONTAIN.toneChroma * chroma(color) && hueDistance(hue(lab), hue(color)) <= CONTAIN.toneHue;
    });
  };
  const light = (index: number) => alpha[index] > 0 && lightness[index] >= line;
  const reached = new Uint8Array(mask.length);
  const queue: number[] = [];
  const reach = (index: number) => {
    reached[index] = 1;
    if (light(index)) queue.push(index);
  };
  for (let index = 0; index < mask.length; index++) if (mask[index] && (forced[index] || alike(index))) reach(index);
  while (queue.length > 0) {
    const index = queue.pop()!;
    const x = index % width;
    const y = (index - x) / width;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const next = index + dy * width + dx;
        if (reached[next] || !mask[next]) continue;
        if (dx !== 0 && dy !== 0 && !light(index + dx) && !light(index + dy * width)) continue;
        reach(next);
      }
    }
  }
  return mask.map((value, index) => (value && !reached[index] && lightness[index] >= CONTAIN.clearL ? 0 : value));
}

/**
 * Saca de `core` las piezas (4 vecinos) donde caen los puntos `[x, y]` normalizados: la pieza del píxel o, si el punto
 * cayó sobre un contorno, la más cercana a menos de `SEED_REACH` píxeles. Sirve para dejar afuera una parte del mismo
 * color que no se pregunta (la llama de adentro del globo de Chandelure, las patas de Rowlet). Devuelve lo que queda,
 * lo que se sacó y los puntos que no cayeron en ninguna pieza.
 */
export function removePieces(
  core: Uint8Array,
  points: readonly (readonly [number, number])[],
  width: number,
  height: number,
  reach: number = SEED_REACH,
): { core: Uint8Array; removed: Uint8Array; missed: (readonly [number, number])[] } {
  const { labels } = components(core, width, height);
  const drop = new Set<number>();
  const missed: (readonly [number, number])[] = [];
  for (const point of points) {
    const { x, y } = seedPixel(point, width, height);
    let label = labels[y * width + x];
    let bestDistance = Infinity;
    for (let dy = -reach; dy <= reach && label === 0; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        const distance = dx * dx + dy * dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || distance > reach * reach || distance >= bestDistance) continue;
        if (labels[ny * width + nx] !== 0) {
          bestDistance = distance;
          label = labels[ny * width + nx];
        }
      }
    }
    if (label === 0) missed.push(point);
    else drop.add(label);
  }
  const kept = new Uint8Array(core.length);
  const removed = new Uint8Array(core.length);
  for (let index = 0; index < core.length; index++) {
    if (!core[index]) continue;
    if (drop.has(labels[index])) removed[index] = 1;
    else kept[index] = 1;
  }
  return { core: kept, removed, missed };
}

/**
 * Unión de las máscaras de las zonas elegidas, sin margen: de acá sale el color correcto. Suma las piezas de esos
 * mismos colores que quedaron afuera de la zona por chicas (desde `minSpot`, después de una apertura que borra las
 * motas sueltas del borde entre dos colores), aunque estén rodeadas por otra zona: así no queda a la vista una mancha
 * del color que se pregunta.
 */
export function coreMask(analysis: Analysis, chosen: readonly number[], tinySpots = false): Uint8Array {
  const { width, height, labels, valid, regions, validPixels } = analysis;
  const core = new Uint8Array(width * height);
  for (const region of chosen) {
    const mask = regions[region].mask;
    for (let index = 0; index < core.length; index++) if (mask[index]) core[index] = 1;
  }
  const groups = new Set(chosen.map((region) => regions[region].group));
  let spots: Uint8Array = new Uint8Array(core.length);
  for (let index = 0; index < core.length; index++) if (valid[index] && groups.has(labels[index]) && !core[index]) spots[index] = 1;
  // Con `tinySpots` (la entrada lo pide con `spots: true`) entran también las manchitas de pocos píxeles, sin la apertura.
  if (!tinySpots) spots = open(spots, width, height, 1);
  const minimum = tinySpots ? SEGMENT.minTinySpot : SEGMENT.minSpot * validPixels;
  const { labels: pieces, sizes } = components(spots, width, height);
  for (let index = 0; index < core.length; index++) if (spots[index] && sizes[pieces[index]] >= minimum) core[index] = 1;
  return core;
}

/**
 * El punto más adentro de la pieza más grande de una zona (el más lejano de su borde, con distancia de 4 vecinos),
 * normalizado de 0 a 1 con tres decimales. Es la semilla de una propuesta.
 */
export function interiorSeed(mask: Uint8Array, width: number, height: number): [number, number] {
  const { labels, sizes } = components(mask, width, height);
  let largest = 1;
  for (let label = 2; label < sizes.length; label++) if (sizes[label] > sizes[largest]) largest = label;
  const distance = new Int32Array(mask.length);
  const big = width + height;
  for (let index = 0; index < mask.length; index++) distance[index] = labels[index] === largest ? big : 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (distance[index] === 0) continue;
      const up = y > 0 ? distance[index - width] : 0;
      const left = x > 0 ? distance[index - 1] : 0;
      distance[index] = Math.min(distance[index], up + 1, left + 1);
    }
  }
  let bestIndex = -1;
  let bestDistance = 0;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const index = y * width + x;
      if (distance[index] === 0) continue;
      const down = y < height - 1 ? distance[index + width] : 0;
      const right = x < width - 1 ? distance[index + 1] : 0;
      distance[index] = Math.min(distance[index], down + 1, right + 1);
    }
  }
  for (let index = 0; index < mask.length; index++) {
    if (distance[index] > bestDistance) {
      bestDistance = distance[index];
      bestIndex = index;
    }
  }
  const x = bestIndex % width;
  const y = (bestIndex - x) / width;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return [round((x + 0.5) / width), round((y + 0.5) / height)];
}
