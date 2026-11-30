// Conversión de sRGB a OKLab (Björn Ottosson, 2020), escrita a mano: el modo Color agrupa los píxeles y mide
// distancias en este espacio porque ahí la distancia se parece a la diferencia que ve el ojo (SPEC "Modo Color").

export interface Lab {
  readonly L: number;
  readonly a: number;
  readonly b: number;
}

/** Componente sRGB (0 a 255) a lineal (0 a 1). */
export function srgbToLinear(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Tabla de los 256 valores lineales: convertir una imagen entera es una búsqueda por canal. */
const LINEAR = Float64Array.from({ length: 256 }, (_, value) => srgbToLinear(value));

/** Color sRGB (0 a 255 por canal) a OKLab. */
export function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = LINEAR[r];
  const lg = LINEAR[g];
  const lb = LINEAR[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717925 * m - 0.808675766 * s,
  };
}

/** Croma: distancia al eje de los grises. */
export function chroma(lab: Lab): number {
  return Math.hypot(lab.a, lab.b);
}

/** Tono en grados, de 0 a 360. */
export function hue(lab: Lab): number {
  return ((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360;
}

/** Diferencia de tono en grados, de 0 a 180. */
export function hueDistance(first: number, second: number): number {
  return Math.abs((((first - second + 180) % 360) + 360) % 360 - 180);
}

export function hexToRgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}
