// Las líneas divisorias quedan fuera de la máscara, pero su borde suavizado conserva el color original del dibujo. Mientras
// se pinta, esos píxeles se muestran en gris oscuro: la línea se sigue viendo y no asoma el color que hay que adivinar.

/** Un píxel sin pintar y pegado a la zona es de un trazo si ninguno de sus canales llega a este valor. */
const LINE_MAX = 170;
/** Cuánto del brillo del trazo queda en su gris. */
const LINE_SHADE = 0.65;

export interface LinePixels {
  /** Posición de cada píxel en los datos RGBA de la imagen. */
  readonly offsets: Uint32Array;
  /** El gris con que se muestra cada uno. */
  readonly grays: Uint8ClampedArray;
}

/** De la imagen y la máscara (RGBA de `size` × `size`), los píxeles de trazo pegados en cruz a la zona pintada. */
export function linePixels(image: Uint8ClampedArray, mask: Uint8ClampedArray, size: number): LinePixels {
  const painted = (x: number, y: number) => x >= 0 && y >= 0 && x < size && y < size && mask[(y * size + x) * 4] >= 128;
  const offsets: number[] = [];
  const grays: number[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (painted(x, y) || !(painted(x - 1, y) || painted(x + 1, y) || painted(x, y - 1) || painted(x, y + 1))) continue;
      const offset = (y * size + x) * 4;
      const red = image[offset];
      const green = image[offset + 1];
      const blue = image[offset + 2];
      if (image[offset + 3] === 0 || Math.max(red, green, blue) >= LINE_MAX) continue;
      offsets.push(offset);
      grays.push((0.299 * red + 0.587 * green + 0.114 * blue) * LINE_SHADE);
    }
  }
  return { offsets: Uint32Array.from(offsets), grays: Uint8ClampedArray.from(grays) };
}
