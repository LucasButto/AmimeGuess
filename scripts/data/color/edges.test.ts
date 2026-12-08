import { describe, expect, it } from 'vitest';
import { acrossLines, closeEdges } from './edges.ts';
import { evaluatePart } from './rules.ts';
import { analyze } from './segment.ts';

const SIZE = 40;
type Rgb = readonly [number, number, number];
const RED: Rgb = [220, 60, 60];
const RED_MIX: Rgb = [150, 40, 40];
const BLUE: Rgb = [50, 90, 210];
const GRAY: Rgb = [170, 170, 170];
const DARK_GRAY: Rgb = [55, 55, 55];
const BLACK: Rgb = [10, 10, 10];

function canvas() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const fill = (x0: number, y0: number, width: number, height: number, [r, g, b]: Rgb) => {
    for (let y = y0; y < y0 + height; y++) for (let x = x0; x < x0 + width; x++) data.set([r, g, b, 255], (y * SIZE + x) * 4);
  };
  return { data, fill };
}

function rect(x0: number, y0: number, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(SIZE * SIZE);
  for (let y = y0; y < y0 + height; y++) mask.fill(1, y * SIZE + x0, y * SIZE + x0 + width);
  return mask;
}

const run = (data: Uint8Array, mask: Uint8Array, blocked: Uint8Array = new Uint8Array(SIZE * SIZE)) => closeEdges(data, SIZE, SIZE, mask, blocked);
const column = (found: Map<number, unknown>, x: number) => [...found.keys()].filter((index) => index % SIZE === x).length;

describe('cierre de bordes', () => {
  /** Un cuadrado rojo con contorno negro; la máscara deja sin pintar las dos columnas pegadas al contorno derecho. */
  function framed() {
    const { data, fill } = canvas();
    fill(5, 5, 30, 30, BLACK);
    fill(7, 7, 26, 26, RED);
    fill(32, 7, 1, 26, RED_MIX);
    return { data, fill, mask: rect(7, 7, 24, 26) };
  }

  it('suma el resto de la parte junto al contorno, con su borde suavizado', () => {
    const { data, mask } = framed();
    const found = run(data, mask);
    expect(column(found, 31)).toBe(26);
    expect(column(found, 32)).toBe(26);
  });

  it('nunca pinta el trazo ni pasa al otro lado', () => {
    const { data, fill, mask } = framed();
    fill(35, 5, 4, 30, RED);
    const found = run(data, mask);
    expect(column(found, 33)).toBe(0);
    expect(column(found, 35)).toBe(0);
  });

  /** Un cuadrado rojo con un trazo pintado en la columna 30 y, del otro lado, una zona clara de `width` columnas. */
  function beyondLine(width: number) {
    const { data, fill } = canvas();
    fill(5, 5, 33, 30, BLACK);
    fill(7, 7, 23, 26, RED);
    fill(30, 7, 1, 26, [60, 20, 20]);
    fill(31, 7, width, 26, [235, 224, 224]);
    return run(data, rect(7, 7, 24, 26));
  }

  it('no pinta el borde iluminado de la mancha vecina, al otro lado de un trazo que quedó pintado', () => {
    expect(column(beyondLine(7), 31)).toBe(0);
  });

  it('sí pinta una tira fina de brillo encerrada entre dos trazos', () => {
    expect(column(beyondLine(2), 31)).toBeGreaterThan(0);
  });

  it('no suma una mancha de otro color', () => {
    const { data, fill, mask } = framed();
    fill(31, 14, 2, 8, BLUE);
    const found = run(data, mask);
    expect([...found.keys()].some((index) => data[index * 4 + 2] === BLUE[2])).toBe(false);
    expect(column(found, 31)).toBe(18);
  });

  it('un hueco gris oscuro no es la sombra de una parte clara', () => {
    const { data, fill } = canvas();
    fill(5, 5, 30, 30, BLACK);
    fill(7, 7, 26, 26, GRAY);
    fill(31, 14, 2, 8, DARK_GRAY);
    const found = run(data, rect(7, 7, 24, 26));
    expect([...found.keys()].some((index) => data[index * 4] === DARK_GRAY[0])).toBe(false);
  });

  it('respeta lo bloqueado', () => {
    const { data, mask } = framed();
    const blocked = rect(31, 7, 2, 13);
    const found = run(data, mask, blocked);
    expect(column(found, 31)).toBe(13);
  });

  /** Un cuadrado rojo con una mancha gris cerrada por un trazo negro; la máscara se mete dos columnas en la mancha. */
  function spotted() {
    const { data, fill } = canvas();
    fill(3, 3, 34, 34, BLACK);
    fill(5, 5, 30, 30, RED);
    fill(14, 10, 13, 18, BLACK);
    fill(15, 11, 11, 16, GRAY);
    const mask = rect(5, 5, 30, 30);
    for (let y = 10; y < 28; y++) mask.fill(0, y * SIZE + 14, y * SIZE + 27);
    for (let y = 11; y < 27; y++) mask.fill(1, y * SIZE + 15, y * SIZE + 17);
    return { data, mask };
  }
  const across = (data: Uint8Array, mask: Uint8Array, keep: Uint8Array = new Uint8Array(SIZE * SIZE)) => acrossLines(data, SIZE, SIZE, mask, keep);

  it('saca la orilla que quedó pintada del otro lado de un trazo, y solo esa', () => {
    const { data, mask } = spotted();
    const found = across(data, mask);
    expect(found).toHaveLength(32);
    expect(found.every((index) => data[index * 4] === GRAY[0])).toBe(true);
  });

  it('no saca lo que pide la fuente', () => {
    const { data, mask } = spotted();
    expect(across(data, mask, rect(15, 11, 2, 16))).toHaveLength(0);
  });

  /** Dos mitades rojas separadas por `line`; la máscara pinta la izquierda y un hilo de una columna en la derecha. */
  function halves(line: Rgb) {
    const { data, fill } = canvas();
    fill(3, 3, 34, 34, BLACK);
    fill(5, 5, 30, 30, RED);
    fill(20, 5, 2, 30, line);
    const mask = rect(5, 5, 15, 30);
    for (let y = 8; y < 33; y++) mask[y * SIZE + 22] = 1;
    return { data, mask };
  }

  it('saca un hilo pintado del otro lado de la tinta aunque sea del mismo color', () => {
    const { data, mask } = halves(BLACK);
    const found = across(data, mask);
    expect(found).toHaveLength(25);
    expect(found.every((index) => index % SIZE === 22)).toBe(true);
  });

  it('no saca un detalle chico que no tiene pintura del otro lado del trazo', () => {
    const { data, mask } = halves(BLACK);
    // Un segundo hilo lejos de lo pintado: no cruzó desde ningún lado.
    for (let y = 8; y < 33; y++) mask[y * SIZE + 33] = 1;
    expect(across(data, mask).every((index) => index % SIZE === 22)).toBe(true);
  });

  it('no saca una punta maciza separada por un trazo', () => {
    const { data, fill } = canvas();
    fill(3, 3, 34, 34, BLACK);
    fill(5, 5, 30, 30, RED);
    fill(20, 5, 2, 30, BLACK);
    fill(25, 5, 2, 30, BLACK);
    const mask = rect(5, 5, 15, 30);
    for (let y = 8; y < 11; y++) mask.fill(1, y * SIZE + 22, y * SIZE + 25);
    expect(across(data, mask)).toHaveLength(0);
  });

  it('no saca ese hilo si lo que separa es una sombra y no un trazo', () => {
    const { data, mask } = halves([120, 35, 35]);
    expect(across(data, mask)).toHaveLength(0);
  });

  it('no saca una franja de la parte que no tiene contorno', () => {
    const { data, fill } = canvas();
    fill(3, 3, 34, 34, BLACK);
    fill(5, 5, 30, 30, GRAY);
    fill(5, 5, 3, 30, RED);
    fill(22, 5, 13, 30, BLACK);
    fill(23, 6, 11, 28, RED);
    const mask = rect(5, 5, 3, 30);
    for (let y = 6; y < 34; y++) mask.fill(1, y * SIZE + 23, y * SIZE + 34);
    expect(across(data, mask)).toHaveLength(0);
  });

  it('con `keepMarks` queda lo marcado junto a un trazo, aunque sea un hilo del otro lado', () => {
    const { data, mask } = halves(BLACK);
    const analysis = analyze({ width: SIZE, height: SIZE, data });
    const thread = 20 * SIZE + 22;
    const painted = (keepMarks?: boolean) => {
      const result = evaluatePart(analysis, [[0.3, 0.5]], { excludeSkin: false, exact: true, literal: true, tight: true, add: mask, keepMarks });
      if (!result.ok) throw new Error(result.problems.join('; '));
      return result.mask[thread];
    };
    expect(painted()).toBe(0);
    expect(painted(true)).toBe(1);
  });

  it('corre al final de la parte: devuelve el borde que sacó un límite de brillo, salvo en `keepOut`', () => {
    const { data } = framed();
    const analysis = analyze({ width: SIZE, height: SIZE, data });
    const painted = (keepOut?: [number, number, number, number][]) => {
      const result = evaluatePart(analysis, [[0.5, 0.5]], { excludeSkin: false, tight: true, minLightness: 0.5, keepOut });
      if (!result.ok) throw new Error(result.problems.join('; '));
      return result.mask;
    };
    const edge = 20 * SIZE + 32;
    expect(painted()[edge]).toBe(1);
    expect(painted([[32 / SIZE, 0, 33 / SIZE, 1]])[edge]).toBe(0);
  });
});
