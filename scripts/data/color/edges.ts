// Cierre de bordes del modo Color: lo último que hace `evaluatePart`. La máscara elegida por color deja sin pintar restos
// junto a los contornos (cuñas entre dos trazos, puntas finas, el borde suavizado, algún brillo). Esta pasada los suma
// mirando solo la imagen alrededor de lo ya pintado: nunca cruza un trazo ni suma una mancha de otro color.

import { EDGES } from './config.ts';
import { rgbToOklab } from './oklab.ts';

/** Por qué entró cada píxel: sirve para revisar y para los tests. */
export type EdgeReason = 'cuña' | 'brillo' | 'borde' | 'brillo-borde';

/** [brillo, a, b] del color de la parte cerca de un píxel. */
type Ref = readonly [number, number, number];

/** Lo que se calcula de la imagen y la máscara antes de mirar bordes: colores, trazos y el interior de lo pintado. */
function prepare(data: Uint8Array, width: number, height: number, mask: Uint8Array) {
  const total = width * height;
  const L = new Float32Array(total);
  const A = new Float32Array(total);
  const B = new Float32Array(total);
  const alpha = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    alpha[i] = data[i * 4 + 3]!;
    if (!alpha[i]) continue;
    const lab = rgbToOklab(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    L[i] = lab.L;
    A[i] = lab.a;
    B[i] = lab.b;
  }
  const neighbors = (i: number) => {
    const x = i % width;
    const y = (i - x) / width;
    const out: number[] = [];
    if (x > 0) out.push(i - 1);
    if (x < width - 1) out.push(i + 1);
    if (y > 0) out.push(i - width);
    if (y < height - 1) out.push(i + width);
    return out;
  };
  /** Índices de la imagen a lo sumo `reach` píxeles de `i` en cada eje (sin contar `i`). */
  const around = (i: number, reach: number) => {
    const x = i % width;
    const y = (i - x) / width;
    const out: number[] = [];
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const X = x + dx;
        const Y = y + dy;
        if ((dx || dy) && X >= 0 && Y >= 0 && X < width && Y < height) out.push(Y * width + X);
      }
    }
    return out;
  };

  /** El interior de lo pintado: de acá sale el color de la parte. */
  const core = new Uint8Array(total);
  const coreLightness: number[] = [];
  for (let i = 0; i < total; i++) {
    if (!mask[i] || alpha[i]! <= 200) continue;
    const next = neighbors(i);
    if (next.length !== 4 || !next.every((n) => mask[n])) continue;
    core[i] = 1;
    coreLightness.push(L[i]!);
  }
  if (coreLightness.length === 0) return null;
  coreLightness.sort((a, b) => a - b);

  // Trazo: lo muy oscuro respecto de la parte, o el centro de una línea fina que no llega a ser tan oscura.
  const inkLightness = Math.min(EDGES.ink, Math.max(EDGES.inkMin, coreLightness[coreLightness.length >> 2]! - EDGES.inkBelow));
  const rise = Math.max(EDGES.ridgeRiseMin, Math.min(EDGES.ridgeRiseMax, (coreLightness[coreLightness.length >> 1]! - 0.1) * 0.3));
  /** Brillo del píxel; fuera de la imagen o transparente cuenta como claro (el fondo). */
  const lightness = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height || alpha[y * width + x]! < 100 ? 1 : L[y * width + x]!);
  const ridge = (i: number) => {
    const own = L[i]!;
    if (own >= EDGES.ridgeBelow) return false;
    const x = i % width;
    const y = (i - x) / width;
    return ([[1, 0], [0, 1], [1, 1], [1, -1]] as const).some(([dx, dy]) => {
      if (own > lightness(x + dx, y + dy) + 0.005 || own > lightness(x - dx, y - dy) + 0.005) return false;
      const side = (sign: number) => Math.max(lightness(x + sign * dx, y + sign * dy), lightness(x + 2 * sign * dx, y + 2 * sign * dy));
      return Math.min(side(1), side(-1)) - own >= rise;
    });
  };
  const ink = new Uint8Array(total);
  for (let i = 0; i < total; i++) if (alpha[i]! >= 100 && (L[i]! < inkLightness || ridge(i))) ink[i] = 1;

  /** Color medio de los `EDGES.samples` píxeles de `samples` más cercanos a `i`. */
  const nearest = (i: number, samples: readonly number[]): Ref => {
    const x = i % width;
    const y = (i - x) / width;
    const close = samples
      .map((s) => [((s % width) - x) ** 2 + (Math.floor(s / width) - y) ** 2, s] as const)
      .sort((a, b) => a[0] - b[0])
      .slice(0, EDGES.samples);
    let l = 0;
    let a = 0;
    let b = 0;
    for (const [, s] of close) {
      l += L[s]!;
      a += A[s]!;
      b += B[s]!;
    }
    return [l / close.length, a / close.length, b / close.length];
  };
  /** ¿Mismo color? */
  const same = (i: number, [l, a, b]: Ref) => Math.abs(L[i]! - l) <= EDGES.sameLightness && Math.hypot(A[i]! - a, B[i]! - b) <= EDGES.sameColor;

  /** Brillo que superan tres de cada cuatro píxeles del interior: lo más oscuro de la parte. */
  const shadow = coreLightness[coreLightness.length >> 2]!;
  /** Brillo mediano del interior. */
  const middle = coreLightness[coreLightness.length >> 1]!;

  return { total, L, A, B, alpha, neighbors, around, core, shadow, middle, lightness, ink, nearest, same };
}

/** Píxeles que se suman a `mask` (imagen RGBA de `width` × `height`). Los de `blocked` no se miran. */
export function closeEdges(data: Uint8Array, width: number, height: number, mask: Uint8Array, blocked: Uint8Array): Map<number, EdgeReason> {
  const added = new Map<number, EdgeReason>();
  const image = prepare(data, width, height, mask);
  if (!image) return added;
  const { total, L, A, B, alpha, neighbors, around, core, lightness, ink, nearest, same } = image;

  /** Distancia (8 vecinos) a lo pintado. */
  const distance = new Uint8Array(total).fill(255);
  let front: number[] = [];
  for (let i = 0; i < total; i++) {
    if (!mask[i]) continue;
    distance[i] = 0;
    front.push(i);
  }
  for (let d = 1; d <= EDGES.reach + 1; d++) {
    const next: number[] = [];
    for (const i of front) {
      for (const j of around(i, 1)) {
        if (distance[j]! <= d) continue;
        distance[j] = d;
        next.push(j);
      }
    }
    front = next;
  }

  const free = (i: number) => alpha[i]! >= 100 && !mask[i] && !blocked[i] && !ink[i];
  const hueGap = (a1: number, b1: number, a2: number, b2: number) => {
    const gap = (Math.abs(Math.atan2(b1, a1) - Math.atan2(b2, a2)) * 180) / Math.PI;
    return gap > 180 ? 360 - gap : gap;
  };
  /** ¿Mismo color, o su sombra y mezcla con el trazo? */
  const shade = (i: number, [l, a, b]: Ref) => {
    const C = Math.hypot(a, b);
    const c = Math.hypot(A[i]!, B[i]!);
    if (Math.abs(L[i]! - l) <= EDGES.sameLightness && Math.hypot(A[i]! - a, B[i]! - b) <= Math.min(EDGES.sameColor, 0.016 + C * 0.35)) return true;
    // `t`: cuánto del camino entre el color de la parte (0) y el trazo (1).
    const t = (l - L[i]!) / Math.max(0.08, l - 0.1);
    if (t < -0.05 || t > EDGES.shadeMax) return false;
    const fade = Math.max(0, t);
    if (C <= 0.035) return Math.hypot(A[i]! - a * (1 - 0.6 * fade), B[i]! - b * (1 - 0.6 * fade)) <= 0.022;
    const expected = C * (1 - 0.75 * fade);
    const hueFits = c < 0.022 ? expected < 0.026 : hueGap(a, b, A[i]!, B[i]!) <= 20;
    return hueFits && c >= expected * 0.65 - 0.006 && c <= C + 0.035;
  };
  /** ¿Brillo: mezcla del color con blanco? */
  const highlight = (i: number, [l, a, b]: Ref) => {
    if (L[i]! < l - 0.02) return false;
    const u = Math.max(0, Math.min(1, (L[i]! - l) / Math.max(0.03, 1 - l)));
    return Math.hypot(A[i]! - a * (1 - u), B[i]! - b * (1 - u)) <= 0.045;
  };
  /** Gris o negro mucho más oscuro que la parte: es otra cosa, no su sombra. */
  const darker = (i: number, [l, a, b]: Ref) => L[i]! < EDGES.darkBelow && l - L[i]! > EDGES.darkDrop && (Math.hypot(a, b) < 0.045 || Math.hypot(A[i]!, B[i]!) < 0.025);
  /** ¿Zona pareja (no una transición)? */
  const flat = (i: number) => {
    const x = i % width;
    const y = (i - x) / width;
    let similar = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && Math.abs(lightness(x + dx, y + dy) - L[i]!) <= 0.035) similar++;
    // Un borde suavizado tiene a lo sumo dos vecinos iguales (los que siguen la línea).
    return similar >= 3;
  };

  // Primero las piezas chicas o finas que quedaron sueltas junto a la pintura: entran enteras si son del color de la parte.
  const seen = new Uint8Array(total);
  /** Piezas que no entran enteras: de ellas solo puede entrar el borde. */
  const rest: number[][] = [];
  for (let start = 0; start < total; start++) {
    if (seen[start] || !free(start)) continue;
    const piece = [start];
    seen[start] = 1;
    for (let k = 0; k < piece.length; k++) {
      for (const n of neighbors(piece[k]!)) {
        if (seen[n] || !free(n)) continue;
        seen[n] = 1;
        piece.push(n);
      }
    }
    if (piece.every((i) => distance[i]! > EDGES.near)) continue;
    if (piece.length > EDGES.strip) {
      rest.push(piece);
      continue;
    }
    const own = new Set(piece);
    /** Cuántos pasos entra cada píxel desde el borde de la pieza. */
    const depth = new Map<number, number>();
    let layer = piece.filter((i) => neighbors(i).some((n) => !own.has(n)));
    for (const i of layer) depth.set(i, 1);
    let deepest = 1;
    while (layer.length > 0) {
      const next: number[] = [];
      for (const i of layer) {
        for (const n of neighbors(i)) {
          if (!own.has(n) || depth.has(n)) continue;
          depth.set(n, depth.get(i)! + 1);
          deepest = Math.max(deepest, depth.get(i)! + 1);
          next.push(n);
        }
      }
      layer = next;
    }
    if (piece.length > EDGES.pocket && deepest > EDGES.stripDepth) {
      rest.push(piece);
      continue;
    }
    const xs = piece.map((i) => i % width);
    const ys = piece.map((i) => Math.floor(i / width));
    let samples: number[] = [];
    for (const margin of [6, 12]) {
      samples = [];
      for (let y = Math.max(0, Math.min(...ys) - margin); y <= Math.min(height - 1, Math.max(...ys) + margin); y++) {
        for (let x = Math.max(0, Math.min(...xs) - margin); x <= Math.min(width - 1, Math.max(...xs) + margin); x++) if (core[y * width + x]) samples.push(y * width + x);
      }
      if (samples.length >= 8) break;
    }
    if (samples.length < 3) continue;
    const reached = piece.filter((i) => distance[i]! <= EDGES.reach);
    if (reached.length < piece.length * 0.8) {
      rest.push(piece);
      continue;
    }
    const refs = new Map(reached.map((i) => [i, nearest(i, samples)]));
    if (piece.length > 6 && reached.filter((i) => darker(i, refs.get(i)!)).length >= reached.length * 0.5) {
      rest.push(piece);
      continue;
    }
    // Borde de la pieza: cuánto da a lo pintado y cuánto a trazos o al fondo.
    let edges = 0;
    let painted = 0;
    let outlined = 0;
    for (const i of piece) {
      for (const n of neighbors(i)) {
        if (own.has(n)) continue;
        edges++;
        if (mask[n]) painted++;
        else if (alpha[n]! < 100 || L[n]! < 0.3) outlined++;
      }
    }
    // Metida dentro de lo pintado y casi sin trazo: un lunar o una marca, no una cuña. Entra solo si es del mismo tono.
    const inside = outlined < edges * 0.2 && painted >= edges * 0.35;
    if (painted < edges * 0.4 && piece.length > 14) {
      // Separada de la pintura por trazos. Un anillo oscuro alrededor es un ojo: no entra.
      const ring = new Set<number>();
      for (const i of piece) {
        const x = i % width;
        const y = (i - x) / width;
        for (const j of around(i, 4)) if (!own.has(j) && Math.max(Math.abs((j % width) - x), Math.abs(Math.floor(j / width) - y)) >= 3) ring.add(j);
      }
      let dark = 0;
      for (const j of ring) if (alpha[j]! >= 100 && L[j]! < 0.36) dark++;
      if (dark >= ring.size * 0.52) continue;
      if (deepest > 2) {
        // Con cuerpo propio: solo si es casi del mismo tono (un iris o el brillo de un ojo, no).
        const ref = refs.get(reached[0]!)!;
        const middle = piece.filter((i) => depth.get(i)! > 1).map((i) => L[i]!).sort((p, q) => p - q);
        const drop = ref[0] - middle[middle.length >> 1]!;
        if (drop < -0.015 || drop > (Math.hypot(ref[1], ref[2]) < 0.035 ? 0.17 : 0.45 * Math.max(0.08, ref[0] - 0.1))) continue;
      }
    }
    const fits = (i: number) => (inside && piece.length > 6 ? same(i, refs.get(i)!) : shade(i, refs.get(i)!));
    if (reached.filter(fits).length >= reached.length * EDGES.share) {
      for (const i of reached) {
        if (darker(i, refs.get(i)!) && flat(i)) continue;
        if (fits(i) || highlight(i, refs.get(i)!) || (!inside && neighbors(i).filter((n) => own.has(n) || mask[n]).length >= 2)) added.set(i, 'cuña');
      }
      continue;
    }
    let sides = 0;
    let touching = 0;
    for (const i of piece) {
      for (const n of neighbors(i)) {
        if (own.has(n)) continue;
        sides++;
        if (mask[n]) touching++;
      }
    }
    if (piece.length <= EDGES.highlightPixels && deepest <= 2 && touching >= sides * 0.22) {
      const lit = reached.filter((i) => (inside ? same(i, refs.get(i)!) : shade(i, refs.get(i)!)) || highlight(i, refs.get(i)!));
      if (lit.length >= reached.length * EDGES.highlightShare) {
        for (const i of lit) added.set(i, 'brillo');
        continue;
      }
    }
    rest.push(piece);
  }

  // De las piezas grandes, solo el resto atrapado entre la pintura y un trazo, de a un píxel y dos veces.
  const grown = Uint8Array.from(mask);
  for (const i of added.keys()) grown[i] = 1;
  const byLine = (i: number) => around(i, 2).some((j) => ink[j] || alpha[j]! < 100);
  for (let pass = 0; pass < EDGES.rimPasses; pass++) {
    const found: [number, EdgeReason][] = [];
    for (const piece of rest) {
      for (const i of piece) {
        if (grown[i] || !neighbors(i).some((n) => grown[n]) || !byLine(i)) continue;
        const samples = [i, ...around(i, 4)].filter((j) => core[j]);
        if (samples.length < 3) continue;
        const ref = nearest(i, samples);
        if (darker(i, ref) && flat(i)) continue;
        if (shade(i, ref)) found.push([i, 'borde']);
        else if (highlight(i, ref) && neighbors(i).some((n) => ink[n]) && neighbors(i).some((n) => mask[n])) found.push([i, 'brillo-borde']);
      }
    }
    for (const [i, reason] of found) {
      grown[i] = 1;
      added.set(i, reason);
    }
  }

  // Por último, nada claro puede quedar sobre la mancha vecina: lo que entró más claro que la parte, no llega al interior
  // de lo pintado sin cruzar algo oscuro y del otro lado se ensancha, es el borde iluminado de otra cosa. Una tira fina
  // encerrada entre dos trazos es un brillo de la parte y se queda.
  /** Lo que se alcanza desde `start`, a lo sumo a `limit` píxeles, pasando por los píxeles que cumplen `ok`. */
  const spread = (start: number, limit: number, ok: (n: number) => boolean) => {
    const x = start % width;
    const y = (start - x) / width;
    const reached = new Set([start]);
    for (const i of reached) {
      for (const n of neighbors(i)) {
        if (!reached.has(n) && Math.max(Math.abs((n % width) - x), Math.abs(Math.floor(n / width) - y)) <= limit && ok(n)) reached.add(n);
      }
    }
    return reached;
  };
  const crossed = [...added.keys()].filter((start) => {
    const samples = around(start, EDGES.path).filter((j) => core[j]);
    if (samples.length < 3) return false;
    const ref = nearest(start, samples);
    if (same(start, ref) || L[start]! <= ref[0] + EDGES.lighter) return false;
    const inward = spread(start, EDGES.inward, (n) => (mask[n] !== 0 || added.has(n)) && !ink[n] && L[n]! >= ref[0] - EDGES.bodyDrop);
    if ([...inward].some((i) => core[i])) return false;
    const beyond = spread(start, EDGES.path, (n) => !mask[n] && !ink[n] && (alpha[n]! < 100 || L[n]! >= ref[0] - EDGES.bodyDrop));
    // Ancho: algún píxel con un cuadrado de 5 × 5 entero de su lado, o salida al fondo.
    return [...beyond].some((i) => alpha[i]! < 100 || around(i, 2).filter((j) => beyond.has(j)).length === 24);
  });
  for (const i of crossed) added.delete(i);
  return added;
}

/**
 * Píxeles pintados que quedaron del otro lado de un trazo: una orilla fina metida en la mancha vecina (las manchas de la
 * cabeza de Bulbasaur, el blanco de un ojo), venga del margen de la máscara o del cierre de bordes. Se mira por regiones de
 * la imagen separadas por trazos: en una que está casi sin pintar, sale lo pintado que no tiene cuerpo y no es del color de
 * la parte, y también cualquier hilo pegado a un trazo de tinta, sea del color que sea. Los píxeles de `keep` (pedidos por
 * la fuente) no se tocan.
 */
export function acrossLines(data: Uint8Array, width: number, height: number, mask: Uint8Array, keep: Uint8Array): number[] {
  const image = prepare(data, width, height, mask);
  if (!image) return [];
  const { total, L, A, B, alpha, neighbors, around, core, shadow, middle, ink, nearest } = image;
  /** Distancia OKLab de un píxel a un color. */
  const away = (i: number, [l, a, b]: Ref) => Math.hypot(L[i]! - l, A[i]! - a, B[i]! - b);
  const found = new Set<number>();

  /** Regiones de la imagen separadas por `wall` (-1: trazo o fondo), sus píxeles y cuántos de cada una están pintados. */
  const split = (wall: (i: number) => boolean) => {
    const region = new Int32Array(total).fill(-1);
    const regions: number[][] = [];
    for (let start = 0; start < total; start++) {
      if (region[start] !== -1 || wall(start)) continue;
      const pixels = [start];
      region[start] = regions.length;
      for (const i of pixels) {
        for (const n of neighbors(i)) {
          if (region[n] !== -1 || wall(n)) continue;
          region[n] = regions.length;
          pixels.push(n);
        }
      }
      regions.push(pixels);
    }
    return { region, regions, painted: regions.map((pixels) => pixels.reduce((sum, i) => sum + (mask[i] ? 1 : 0), 0)) };
  };

  /** Una pasada por color, con `wall` como lo que separa una región de otra. */
  const pass = (wall: (i: number) => boolean) => {
    const { region, regions, painted } = split(wall);
    /** Interior de una región mayormente pintada: de ahí sale el color de la parte. */
    const own = (i: number) => core[i] === 1 && region[i]! >= 0 && painted[region[i]!]! >= regions[region[i]!]!.length * 0.5;
    const seen = new Uint8Array(total);
    for (const [id, pixels] of regions.entries()) {
      if (pixels.length < EDGES.foreignMin || painted[id] === 0 || painted[id]! >= pixels.length * EDGES.foreignShare) continue;
      /** ¿Claramente del color de la región donde está y no del de la parte? */
      const foreign = (i: number) => {
        const rest = around(i, EDGES.regionReach).filter((j) => region[j] === id && !mask[j]);
        const part = around(i, EDGES.partReach).filter(own);
        return rest.length >= 3 && part.length >= 3 && away(i, nearest(i, rest)) < EDGES.foreignRatio * away(i, nearest(i, part));
      };
      for (const start of pixels) {
        if (!mask[start] || seen[start]) continue;
        const piece = [start];
        seen[start] = 1;
        for (const i of piece) {
          for (const n of neighbors(i)) {
            if (seen[n] || !mask[n] || region[n] !== id) continue;
            seen[n] = 1;
            piece.push(n);
          }
        }
        const side = 2 * EDGES.deep + 1;
        const deep = piece.filter((i) => around(i, EDGES.deep).filter((j) => region[j] === id).length === side * side - 1);
        if (deep.length >= Math.max(EDGES.deepMin, piece.length * EDGES.deepShare)) continue;
        // La orilla se decide entera: sacar solo algunos píxeles agujerea una parte bien pintada o deja motas.
        if (piece.filter(foreign).length < piece.length * EDGES.foreignPiece) continue;
        for (const i of piece) if (!keep[i]) found.add(i);
      }
    }
  };

  // Dos formas de separar regiones, y sale lo que marque cualquiera. Con los trazos del cierre de bordes, un solo píxel
  // suavizado de una línea fina une dos regiones; con la línea ensanchada hasta `barrier`, el derrame que cae ahí no se ve.
  const barrier = Math.min(EDGES.barrier, shadow - EDGES.barrierBelow);
  const thin = (i: number) => ink[i] === 1 || alpha[i]! < 100;
  pass(thin);
  pass((i) => thin(i) || L[i]! < barrier);

  // Los hilos del mismo color que la parte (la boca de Hoppip) no se distinguen por color: salen por la forma.
  const cut = Math.min(EDGES.sliverWall, middle - EDGES.sliverBelow);
  if (cut >= EDGES.sliverFloor) {
    const wall = (i: number) => alpha[i]! < 100 || L[i]! < cut;
    const tinted = (i: number) => alpha[i]! >= 100 && L[i]! < EDGES.sliverInk;
    /** ¿La recta entre dos píxeles pasa por la tinta? */
    const inkBetween = (from: number, to: number) => {
      const x = from % width;
      const y = (from - x) / width;
      const dx = (to % width) - x;
      const dy = Math.floor(to / width) - y;
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      for (let k = 1; k < steps; k++) if (tinted(Math.round(y + (dy * k) / steps) * width + Math.round(x + (dx * k) / steps))) return true;
      return false;
    };
    const { region, regions, painted } = split(wall);
    const seen = new Uint8Array(total);
    for (const [id, pixels] of regions.entries()) {
      if (pixels.length < EDGES.sliverRegion || painted[id] === 0 || painted[id]! >= pixels.length * EDGES.sliverShare) continue;
      for (const start of pixels) {
        if (!mask[start] || seen[start]) continue;
        const piece = [start];
        seen[start] = 1;
        for (const i of piece) {
          for (const n of around(i, 1)) {
            if (seen[n] || !mask[n] || region[n] !== id) continue;
            seen[n] = 1;
            piece.push(n);
          }
        }
        if (piece.length > EDGES.sliver || !piece.every((i) => around(i, EDGES.sliverReach).some(wall))) continue;
        // Sin tinta al lado no hay línea que cruzar: es el difuminado entre dos colores y se queda.
        if (!piece.some((i) => around(i, EDGES.sliverReach).some((j) => region[j] === -1 && tinted(j)))) continue;
        // Con un bloque de 3 × 3 no es un hilo: es la punta de una forma de la parte que una línea separa del resto.
        const own = new Set(piece);
        if (piece.some((i) => around(i, 1).filter((j) => own.has(j)).length === 8)) continue;
        // Cruzó desde algún lado: del otro lado de la tinta tiene que estar el interior de lo pintado. Sin eso es un detalle
        // chico de la parte (una ranura, un tallo) cuyo contorno tiene un hueco, y se queda.
        const behind = piece.filter((i) => around(i, EDGES.sliverCross).some((j) => core[j] === 1 && !own.has(j) && inkBetween(i, j)));
        if (behind.length < piece.length * EDGES.sliverBehind) continue;
        for (const i of piece) if (!keep[i]) found.add(i);
      }
    }
  }
  return [...found];
}
