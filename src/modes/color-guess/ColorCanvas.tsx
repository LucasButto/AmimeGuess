'use client';

import { useEffect, useRef, useState } from 'react';
import type { Rgb } from './color';
import styles from './ColorGuessGame.module.scss';

/** Lado del lienzo y de la máscara, en píxeles: el de las imágenes de 512 del sitio. */
const SIZE = 512;

/** Lo que hace falta para repintar la zona rápido: la imagen original, qué píxeles son de la zona y cuánto brillo tiene cada uno. */
interface Painter {
  paint(color: Rgb | null): void;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(src));
    image.src = src;
  });
}

/**
 * Prepara el pintado: la imagen centrada en el lienzo (como la ajusta el script de las máscaras) y, de cada píxel de la
 * máscara, su brillo relativo al de la zona (el percentil 60 del canal más alto). Al pintar, cada píxel toma el color
 * elegido multiplicado por su brillo: así se conservan las sombras del dibujo.
 */
function createPainter(canvas: HTMLCanvasElement, image: HTMLImageElement, mask: HTMLImageElement): Painter | null {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const scratch = document.createElement('canvas');
  scratch.width = SIZE;
  scratch.height = SIZE;
  const maskContext = scratch.getContext('2d', { willReadFrequently: true });
  if (!context || !maskContext) return null;
  const scale = Math.min(SIZE / image.naturalWidth, SIZE / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  context.clearRect(0, 0, SIZE, SIZE);
  context.drawImage(image, (SIZE - width) / 2, (SIZE - height) / 2, width, height);
  const base = context.getImageData(0, 0, SIZE, SIZE);
  maskContext.drawImage(mask, 0, 0, SIZE, SIZE);
  const maskData = maskContext.getImageData(0, 0, SIZE, SIZE).data;

  const pixels: number[] = [];
  const brightness: number[] = [];
  for (let offset = 0; offset < maskData.length; offset += 4) {
    if (maskData[offset] < 128) continue;
    pixels.push(offset);
    brightness.push(Math.max(base.data[offset], base.data[offset + 1], base.data[offset + 2]));
  }
  const sorted = [...brightness].sort((a, b) => a - b);
  const reference = sorted[Math.floor(sorted.length * 0.6)] || 1;
  const offsets = Uint32Array.from(pixels);
  const factors = Float32Array.from(brightness, (value) => value / reference);
  const output = new ImageData(SIZE, SIZE);

  return {
    paint(color) {
      output.data.set(base.data);
      if (color) {
        const data = output.data;
        for (let index = 0; index < offsets.length; index++) {
          const offset = offsets[index];
          const factor = factors[index];
          // `Uint8ClampedArray` recorta lo que pasa de 255.
          data[offset] = color[0] * factor;
          data[offset + 1] = color[1] * factor;
          data[offset + 2] = color[2] * factor;
        }
      }
      context.putImageData(output, 0, 0);
    },
  };
}

interface ColorCanvasProps {
  /** Imagen de 512 px del personaje. */
  image: string;
  /** Máscara de la parte (PNG de 512 px). */
  mask: string;
  /** El color con que se pinta la zona, o `null` para mostrar la imagen original. */
  color: Rgb | null;
  /** Qué muestra el lienzo, para lectores de pantalla. */
  label: string;
  /** Avisa cuando la imagen ya se puede ver (o si falló). */
  onReady?: () => void;
}

/**
 * La imagen del personaje con la zona pintada del color elegido, en un `<canvas>` 2D de 512 × 512 que escala por CSS
 * (sin saltos de layout). Repinta como mucho una vez por cuadro: cada cambio de color cancela el cuadro pendiente.
 */
export function ColorCanvas({ image, mask, color, label, onReady }: ColorCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [painter, setPainter] = useState<Painter | null>(null);
  const readyRef = useRef(onReady);
  useEffect(() => {
    readyRef.current = onReady;
  });

  useEffect(() => {
    // Cada ronda monta otro lienzo (`key`), así que no hay un pintor viejo que limpiar.
    let cancelled = false;
    Promise.all([loadImage(image), loadImage(mask)])
      .then(([picture, zone]) => {
        if (cancelled || !canvasRef.current) return;
        setPainter(createPainter(canvasRef.current, picture, zone));
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) readyRef.current?.();
      });
    return () => {
      cancelled = true;
    };
  }, [image, mask]);

  const [red, green, blue] = color ?? [-1, -1, -1];
  useEffect(() => {
    if (!painter) return;
    const frame = requestAnimationFrame(() => painter.paint(red < 0 ? null : [red, green, blue]));
    return () => cancelAnimationFrame(frame);
  }, [painter, red, green, blue]);

  return <canvas ref={canvasRef} className={styles.canvas} width={SIZE} height={SIZE} role="img" aria-label={label} data-loading={painter === null || undefined} />;
}
