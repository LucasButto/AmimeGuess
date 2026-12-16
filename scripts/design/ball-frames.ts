// npm run design:balls
//
// Arma las tiras de cuadros de las Poké Balls que se abren (piel de Pokémon) a partir de las imágenes que aportó el usuario
// (data/pokemon/source/balls/abrir/):
//   <nombre>.webp           7 bolas en fila, de cerrada a abierta, sobre transparente (poke, super, ultra, veloz, master, ocaso y ente)
//   <nombre>-3cuadros.png   solo 3 bolas (lujo y premier): la primera y la última vienen cortadas por el borde de la imagen
// Salida:
//   public/theme/pokemon/balls/abrir/<nombre>.webp   (7 celdas iguales, una al lado de la otra; WebP de calidad 90 con el alfa sin pérdida: sin pérdida pesaban de 200 a 340 KB)
//   public/theme/pokemon/balls/ente.webp             (la bola cerrada de la Ente, que no tenía imagen suelta: el primer cuadro, de 173 × 173)
// Cada cuadro se recorta a lo que ocupa y se pega en su celda centrado y con la base apoyada abajo: la mitad de abajo de la
// bola queda quieta de un cuadro al otro y solo sube la tapa. La celda mide lo mismo en todas las bolas (el cuadro más ancho
// y el más alto de todos). Imprime las medidas que usa el CSS de `BallOpen` y deja una hoja de control en .screenshots/.
// Se corre a mano cuando cambian las imágenes; no se genera nada en cada visita.
//
// Las de 3 cuadros se completan así (mejor esfuerzo; si el usuario aporta las tiras de 7, se pasan a la lista SEVEN y listo):
//   1. La bola es simétrica: el cuadro cortado por la izquierda o por la derecha se reconstruye espejando la mitad que se ve
//      alrededor del centro (el broche), con el mismo ancho que el cuadro del medio, que sí viene entero.
//   2. Se escalan al ancho de una bola cerrada de las otras tiras (`CLOSED_WIDTH`).
//   3. La tira es: la bola cerrada suelta (public/theme/pokemon/balls/<nombre>.webp), y cada cuadro abierto repetido dos veces.

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SOURCE = path.join(ROOT, 'data', 'pokemon', 'source', 'balls', 'abrir');
const BALLS_DIR = path.join(ROOT, 'public', 'theme', 'pokemon', 'balls');
const OUTPUT = path.join(BALLS_DIR, 'abrir');
const CONTROL = path.join(ROOT, '.screenshots', 'ball-frames.png');
/** Las que vienen con los 7 cuadros. */
const SEVEN = ['poke', 'super', 'ultra', 'veloz', 'master', 'ocaso', 'ente'] as const;
/** Las que vienen con 3 cuadros. */
const THREE = ['lujo', 'premier'] as const;
const FRAMES = 7;
/** Alfa desde el que un píxel cuenta como parte de la bola; el resto (el halo del borde) se borra. */
const SOLID = 128;
/** Un tramo de columnas ocupadas más angosto que esto es una mota suelta, no una bola. */
const MIN_FRAME = 40;
/** Ancho de la bola cerrada en las tiras de 7 cuadros (de 243 a 250 px): a eso se escalan las de 3. */
const CLOSED_WIDTH = 247;
/** La imagen suelta de una bola cerrada mide 173 × 173 y la bola ocupa unos 158 px adentro. */
const SINGLE = 173;
const SINGLE_BALL = 158;

/** Un cuadro ya recortado a lo que ocupa: RGBA con el alfa en 0 o 255. */
interface Piece {
  readonly width: number;
  readonly height: number;
  readonly pixels: Buffer;
}

interface Run {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface Sheet {
  readonly width: number;
  readonly height: number;
  readonly data: Buffer;
}

async function load(file: string): Promise<Sheet> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // Alfa limpio: 0 o 255.
  for (let i = 3; i < data.length; i += 4) data[i] = data[i] >= SOLID ? 255 : 0;
  return { width: info.width, height: info.height, data };
}

/** Los tramos de columnas ocupadas de la hoja, de izquierda a derecha. */
function runs(sheet: Sheet): Run[] {
  const { width, height, data } = sheet;
  const solid = (x: number, y: number) => data[(y * width + x) * 4 + 3] === 255;
  const found: Run[] = [];
  let start = -1;
  for (let x = 0; x <= width; x += 1) {
    let used = false;
    if (x < width) for (let y = 0; y < height && !used; y += 1) used = solid(x, y);
    if (used && start < 0) start = x;
    if (!used && start >= 0) {
      if (x - start >= MIN_FRAME) {
        let top = height;
        let bottom = -1;
        for (let y = 0; y < height; y += 1) {
          for (let column = start; column < x; column += 1) {
            if (!solid(column, y)) continue;
            top = Math.min(top, y);
            bottom = y;
            break;
          }
        }
        found.push({ left: start, right: x - 1, top, bottom });
      }
      start = -1;
    }
  }
  return found;
}

function cut(sheet: Sheet, run: Run): Piece {
  const width = run.right - run.left + 1;
  const height = run.bottom - run.top + 1;
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const from = ((run.top + y) * sheet.width + run.left) * 4;
    sheet.data.copy(pixels, y * width * 4, from, from + width * 4);
  }
  return { width, height, pixels };
}

async function readSeven(name: string): Promise<Piece[]> {
  const sheet = await load(path.join(SOURCE, `${name}.webp`));
  const found = runs(sheet);
  if (found.length !== FRAMES) throw new Error(`${name}: se esperaban ${FRAMES} cuadros y hay ${found.length}.`);
  return found.map((run) => cut(sheet, run));
}

/** Escala un cuadro al ancho pedido y vuelve a dejar el alfa en 0 o 255. */
async function scaleTo(piece: Piece, width: number): Promise<Piece> {
  const height = Math.round((piece.height * width) / piece.width);
  const { data } = await sharp(piece.pixels, { raw: { width: piece.width, height: piece.height, channels: 4 } })
    .resize(width, height, { kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += 4) data[i] = data[i] >= SOLID ? 255 : 0;
  return { width, height, pixels: data };
}

/** Completa un cuadro cortado por un borde: espeja la mitad que se ve alrededor del centro hasta tener `width` de ancho. */
function mirror(piece: Piece, width: number, visible: 'left' | 'right'): Piece {
  // El centro (el broche) está a media bola del borde de la imagen que NO cortó el cuadro.
  const center = visible === 'right' ? piece.width - 1 - (width - 1) / 2 : (width - 1) / 2;
  const middle = (width - 1) / 2;
  const pixels = Buffer.alloc(width * piece.height * 4);
  for (let y = 0; y < piece.height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = Math.abs(x - middle);
      const source = Math.min(piece.width - 1, Math.max(0, Math.round(visible === 'right' ? center + offset : center - offset)));
      piece.pixels.copy(pixels, (y * width + x) * 4, (y * piece.width + source) * 4, (y * piece.width + source) * 4 + 4);
    }
  }
  return { width, height: piece.height, pixels };
}

/** La bola cerrada suelta, recortada a lo que ocupa. */
async function readClosed(name: string): Promise<Piece> {
  const sheet = await load(path.join(BALLS_DIR, `${name}.webp`));
  const [run] = runs(sheet);
  if (!run) throw new Error(`${name}: la imagen suelta de la bola cerrada está vacía.`);
  return cut(sheet, run);
}

async function readThree(name: string): Promise<Piece[]> {
  const sheet = await load(path.join(SOURCE, `${name}-3cuadros.png`));
  const found = runs(sheet);
  if (found.length !== 3) throw new Error(`${name}: se esperaban 3 cuadros y hay ${found.length}.`);
  const [first, middle, last] = found.map((run) => cut(sheet, run));
  if (found[1].left === 0 || found[1].right === sheet.width - 1) throw new Error(`${name}: el cuadro del medio también está cortado.`);
  // El primero y el último vienen cortados por el borde de la imagen; si alguno no lo está, se usa tal cual.
  const complete = [
    found[0].left === 0 ? mirror(first, middle.width, 'right') : first,
    middle,
    found[2].right === sheet.width - 1 ? mirror(last, middle.width, 'left') : last,
  ];
  const opened = await Promise.all(complete.map((piece) => scaleTo(piece, CLOSED_WIDTH)));
  const closed = await scaleTo(await readClosed(name), CLOSED_WIDTH);
  return [closed, opened[0], opened[0], opened[1], opened[1], opened[2], opened[2]];
}

const sheets = [
  ...(await Promise.all(SEVEN.map(async (name) => ({ name, frames: await readSeven(name) })))),
  ...(await Promise.all(THREE.map(async (name) => ({ name, frames: await readThree(name) })))),
];
const even = (n: number) => n + (n % 2);
const cellWidth = even(Math.max(...sheets.flatMap((sheet) => sheet.frames.map((frame) => frame.width))));
const cellHeight = even(Math.max(...sheets.flatMap((sheet) => sheet.frames.map((frame) => frame.height))));

await mkdir(OUTPUT, { recursive: true });
await mkdir(path.dirname(CONTROL), { recursive: true });

const strips: Buffer[] = [];
for (const sheet of sheets) {
  const strip = Buffer.alloc(cellWidth * FRAMES * cellHeight * 4);
  sheet.frames.forEach((frame, index) => {
    const offsetX = index * cellWidth + Math.floor((cellWidth - frame.width) / 2);
    const offsetY = cellHeight - frame.height;
    for (let y = 0; y < frame.height; y += 1) {
      const from = y * frame.width * 4;
      const to = ((offsetY + y) * cellWidth * FRAMES + offsetX) * 4;
      frame.pixels.copy(strip, to, from, from + frame.width * 4);
    }
  });
  const image = sharp(strip, { raw: { width: cellWidth * FRAMES, height: cellHeight, channels: 4 } });
  await image.clone().webp({ quality: 90, alphaQuality: 100 }).toFile(path.join(OUTPUT, `${sheet.name}.webp`));
  strips.push(await image.png().toBuffer());
  const closed = sheet.frames[0];
  console.log(`${sheet.name}: bola cerrada ${closed.width} × ${closed.height} (${(closed.width / cellWidth).toFixed(4)} del ancho y ${(closed.height / cellHeight).toFixed(4)} del alto de la celda)`);
}

console.log(`Celda: ${cellWidth} × ${cellHeight}; tira: ${cellWidth * FRAMES} × ${cellHeight}`);

// La Ente no tenía imagen suelta: es su primer cuadro, escalado para que ocupe lo mismo que las otras en la caja de 173 × 173.
{
  const closed = sheets.find((sheet) => sheet.name === 'ente')!.frames[0];
  const scale = SINGLE_BALL / Math.max(closed.width, closed.height);
  const piece = await scaleTo(closed, Math.round(closed.width * scale));
  await sharp({ create: { width: SINGLE, height: SINGLE, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: piece.pixels, raw: { width: piece.width, height: piece.height, channels: 4 }, left: Math.floor((SINGLE - piece.width) / 2), top: SINGLE - 8 - piece.height }])
    .webp({ quality: 90, alphaQuality: 100 })
    .toFile(path.join(BALLS_DIR, 'ente.webp'));
}

// Hoja de control: las tiras apiladas sobre gris, para mirar que los cuadros estén alineados.
await sharp({ create: { width: cellWidth * FRAMES, height: cellHeight * sheets.length, channels: 4, background: { r: 128, g: 128, b: 128, alpha: 1 } } })
  .composite(strips.map((input, index) => ({ input, left: 0, top: index * cellHeight })))
  .png()
  .toFile(CONTROL);
