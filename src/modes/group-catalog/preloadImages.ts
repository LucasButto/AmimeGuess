const VARIANTS = [256, 512] as const;

/**
 * Pide al navegador las imágenes de contenido (`public/img/<stem>-256|512.webp`) antes de que hagan falta, con los mismos
 * `srcset` y `sizes` que la etiqueta que las va a mostrar: así elige el mismo archivo y el cambio no parpadea.
 */
export function preloadImages(stems: readonly string[], sizes: string): void {
  if (typeof Image === 'undefined') return;
  for (const stem of new Set(stems)) {
    const image = new Image();
    image.sizes = sizes;
    image.srcset = VARIANTS.map((size) => `/img/${stem}-${size}.webp ${size}w`).join(', ');
    image.src = `/img/${stem}-${VARIANTS[VARIANTS.length - 1]}.webp`;
  }
}
