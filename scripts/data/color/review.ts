// Hojas de revisión del modo Color (SPEC "Modo Color", `--review`): hojas de contacto de 25 personajes (nombre,
// parte, máscara en magenta sobre gris y el color correcto) y hojas de detalle con los grupos numerados. Se guardan
// en .screenshots/color/<franquicia>/ (ignorada por git).

import sharp from 'sharp';
import { describeRegion } from './rules.ts';
import type { Analysis } from './segment.ts';

export interface SheetItem {
  readonly id: string;
  readonly name: string;
  readonly part: string;
  /** Color correcto, o null si la parte no es válida. */
  readonly answer: string | null;
  /** Máscara final, o null si la parte no es válida. */
  readonly mask: Uint8Array | null;
  /** Problemas de la parte (vacío si es válida). */
  readonly problems: readonly string[];
  readonly analysis: Analysis;
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const BACKGROUND = [64, 64, 64] as const;
const MAGENTA = [255, 0, 255] as const;

/** La imagen en gris sobre fondo gris oscuro, con `mask` en magenta y cada zona de `tint` en su color. */
function grayImage(analysis: Analysis, mask: Uint8Array | null, tint?: (index: number) => readonly [number, number, number] | null): Buffer {
  const { width, height, data, alpha } = analysis;
  const out = Buffer.alloc(width * height * 3);
  for (let index = 0; index < width * height; index++) {
    const a = alpha[index] / 255;
    const r = data[index * 4] * a + BACKGROUND[0] * (1 - a);
    const g = data[index * 4 + 1] * a + BACKGROUND[1] * (1 - a);
    const b = data[index * 4 + 2] * a + BACKGROUND[2] * (1 - a);
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    let color: readonly [number, number, number] = [gray, gray, gray];
    const over = mask?.[index] ? MAGENTA : (tint?.(index) ?? null);
    if (over) color = [gray * 0.35 + over[0] * 0.65, gray * 0.35 + over[1] * 0.65, gray * 0.35 + over[2] * 0.65];
    out[index * 3] = Math.round(color[0]);
    out[index * 3 + 1] = Math.round(color[1]);
    out[index * 3 + 2] = Math.round(color[2]);
  }
  return out;
}

const TILE = 256;
const CAPTION = 84;
const COLUMNS = 5;

async function tile(item: SheetItem): Promise<Buffer> {
  const { width, height } = item.analysis;
  const image = await sharp(grayImage(item.analysis, item.mask), { raw: { width, height, channels: 3 } })
    .resize(TILE, TILE)
    .png()
    .toBuffer();
  const swatch = item.answer
    ? `<rect x="${TILE - 52}" y="${TILE + 8}" width="44" height="44" fill="${item.answer}" stroke="#fff" stroke-width="2"/>
       <text x="${TILE - 30}" y="${TILE + 70}" font-size="12" text-anchor="middle" fill="#ccc">${item.answer}</text>`
    : '';
  const problem = item.problems.length > 0 ? `<text x="6" y="${TILE + 72}" font-size="11" fill="#ff7070">${escape(item.problems[0])}</text>` : '';
  const caption = Buffer.from(
    `<svg width="${TILE}" height="${TILE + CAPTION}" xmlns="http://www.w3.org/2000/svg" font-family="Arial, sans-serif">
       <text x="6" y="${TILE + 24}" font-size="17" font-weight="bold" fill="#fff">${escape(item.name)}</text>
       <text x="6" y="${TILE + 46}" font-size="15" fill="#ffd36a">${escape(item.part)}</text>
       ${problem}${swatch}
     </svg>`,
  );
  return sharp({ create: { width: TILE, height: TILE + CAPTION, channels: 3, background: '#202020' } })
    .composite([{ input: image, left: 0, top: 0 }, { input: caption, left: 0, top: 0 }])
    .png()
    .toBuffer();
}

/** Una hoja de contacto con hasta 25 personajes. */
export async function contactSheet(items: readonly SheetItem[], title: string): Promise<Buffer> {
  const gap = 8;
  const header = 40;
  const rows = Math.ceil(items.length / COLUMNS);
  const width = COLUMNS * (TILE + gap) + gap;
  const height = header + rows * (TILE + CAPTION + gap) + gap;
  const tiles = await Promise.all(items.map((item) => tile(item)));
  const titleSvg = Buffer.from(
    `<svg width="${width}" height="${header}" xmlns="http://www.w3.org/2000/svg" font-family="Arial, sans-serif"><text x="${gap}" y="28" font-size="20" fill="#fff">${escape(title)}</text></svg>`,
  );
  return sharp({ create: { width, height, channels: 3, background: '#111111' } })
    .composite([
      { input: titleSvg, left: 0, top: 0 },
      ...tiles.map((input, index) => ({
        input,
        left: gap + (index % COLUMNS) * (TILE + gap),
        top: header + Math.floor(index / COLUMNS) * (TILE + CAPTION + gap),
      })),
    ])
    .png()
    .toBuffer();
}

/** Tono para numerar la zona `index` en la hoja de detalle. */
function regionTint(index: number): readonly [number, number, number] {
  const h = ((index * 47) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x];
  return [r * 255, g * 255, b * 255];
}

/** Hoja de detalle: la imagen original, las zonas numeradas con su color y la lista de zonas. */
export async function detailSheet(item: SheetItem, chosen: readonly number[]): Promise<Buffer> {
  const { analysis } = item;
  const { width, height, regions, regionMap } = analysis;
  const original = await sharp(Buffer.from(analysis.data), { raw: { width, height, channels: 4 } })
    .flatten({ background: { r: BACKGROUND[0], g: BACKGROUND[1], b: BACKGROUND[2] } })
    .png()
    .toBuffer();
  const zones = await sharp(
    grayImage(analysis, null, (index) => (regionMap[index] >= 0 ? regionTint(regionMap[index]) : null)),
    { raw: { width, height, channels: 3 } },
  )
    .png()
    .toBuffer();
  const labels = regions
    .map((region, index) => {
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (let pixel = 0; pixel < region.mask.length; pixel++) {
        if (region.mask[pixel] && regionMap[pixel] === index) {
          sx += pixel % width;
          sy += Math.floor(pixel / width);
          count++;
        }
      }
      if (count === 0) return '';
      return `<text x="${width + sx / count}" y="${sy / count + 7}" font-size="22" font-weight="bold" text-anchor="middle" fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke">${index}</text>`;
    })
    .join('');
  const lineHeight = 20;
  const listTop = height + 36;
  const list = regions
    .map((region, index) => {
      const mark = chosen.includes(index) ? '▶ ' : '';
      return `<rect x="10" y="${listTop + index * lineHeight - 13}" width="14" height="14" fill="${describeRegion(region, analysis).slice(0, 7)}"/>
        <text x="30" y="${listTop + index * lineHeight}" font-size="14" fill="${chosen.includes(index) ? '#ffd36a' : '#ddd'}">${mark}${index}: ${escape(describeRegion(region, analysis))}</text>`;
    })
    .join('');
  const total = listTop + regions.length * lineHeight + 20;
  const text = Buffer.from(
    `<svg width="${width * 2}" height="${total}" xmlns="http://www.w3.org/2000/svg" font-family="Arial, sans-serif">
       ${labels}
       <text x="10" y="${height + 24}" font-size="16" fill="#fff">${escape(`${item.name} · ${item.part} · ${item.id}`)}${item.problems.length > 0 ? ` — ${escape(item.problems.join('; '))}` : ''}</text>
       ${list}
     </svg>`,
  );
  return sharp({ create: { width: width * 2, height: total, channels: 3, background: '#111111' } })
    .composite([
      { input: original, left: 0, top: 0 },
      { input: zones, left: width, top: 0 },
      { input: text, left: 0, top: 0 },
    ])
    .png()
    .toBuffer();
}
