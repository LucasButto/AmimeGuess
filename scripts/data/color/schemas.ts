// Esquemas Zod del modo Color (SPEC "Modo Color", Datos): la fuente curada de data/<franquicia>/source/color.json
// y el generado de data/<franquicia>/color.json. Si algo no cumple, el script falla.

import { z } from 'zod';

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HEX = /^#[0-9a-f]{6}$/;

const unit = z.number().min(0).max(1);

export const colorSourceSchema = z
  .object({
    /** Estable: `<entidad>-<parte>` (regla 5). */
    id: z.string().regex(KEBAB),
    entity: z.string().regex(KEBAB),
    /** Texto que se muestra, con artículo. */
    part: z.string().min(1),
    /** Puntos `[x, y]` de 0 a 1 dentro de la zona; cada uno elige un grupo de color. */
    seeds: z.array(z.tuple([unit, unit])).min(1),
    /** Puntos `[x, y]` de 0 a 1 sobre piezas del mismo color que se sacan de la máscara (no se preguntan). */
    exclude: z.array(z.tuple([unit, unit])).min(1).optional(),
    /** Umbral de fusión de tonos, en grados (por defecto 14). */
    hue: z.number().positive().max(180).optional(),
    /** Colores iniciales del k-means (por defecto 12). */
    k: z.number().int().min(2).max(32).optional(),
    /** Pide la hoja de detalle en la revisión. */
    review: z.boolean().optional(),
    verified: z.boolean(),
  })
  .strict();

export const colorSourceFileSchema = z.array(colorSourceSchema);
export type ColorSource = z.infer<typeof colorSourceSchema>;

export const colorPartSchema = z
  .object({
    id: z.string().regex(KEBAB),
    entity: z.string().regex(KEBAB),
    part: z.string().min(1),
    /** Color correcto. */
    answer: z.string().regex(HEX),
    /** Ruta pública de la máscara. */
    mask: z.string().regex(/^\/img\/[a-z0-9-]+\/color\/[a-z0-9-]+\.png$/),
    /** Fracción de la figura que cubre la parte. */
    area: unit,
  })
  .strict();

export const colorPartFileSchema = z.array(colorPartSchema);
export type ColorPart = z.infer<typeof colorPartSchema>;
