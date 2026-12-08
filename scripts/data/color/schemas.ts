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
    /**
     * Círculos `[x, y, radio]` de 0 a 1 sobre un ojo o una boca pegados a la zona: adentro sale de la máscara todo lo que no
     * es del color de la zona (la pupila, el reflejo, la lengua), y la piel de alrededor se sigue pintando. Un cuarto valor
     * opcional cambia la distancia de color que cuenta como "otro color" (0 saca todo el círculo: un brillo blanco sobre piel clara).
     */
    cut: z
      .array(z.union([z.tuple([unit, unit, z.number().positive().max(0.25)]), z.tuple([unit, unit, z.number().positive().max(0.25), z.number().min(0).max(1)])]))
      .min(1)
      .optional(),
    /**
     * Lo contrario de `cut`: círculos `[x, y, radio, distancia?]` donde entran en la máscara los píxeles no oscuros cercanos al
     * color de la zona que quedaron afuera (la sombra gris de un adorno de hueso, encadenada con el cuerpo oscuro).
     */
    /** Brillo OKLab mínimo: la parte se queda solo con lo más claro (el pelaje claro de Zigzagoon, sin la cabeza marrón). */
    minLightness: z.number().min(0).max(1).optional(),
    /** Acepta la parte aunque sea gris o pálida y el personaje tenga otra de color: la eligió el usuario (el cuerpo gris de Spoink). */
    gray: z.literal(true).optional(),
    /** Acepta una parte chica (desde `RULES.minSmallArea`) que eligió el usuario: un ojo (el de Dusclops, los de Shelgon). */
    small: z.literal(true).optional(),
    /** Apertura de la parte, en píxeles: borra los trazos finos que se colaron (el borde de la costura de Feebas) y deja las manchas gruesas. */
    open: z.number().int().min(1).max(3).optional(),
    /**
     * Puntos `[x, y]` desde los que se rellena una región cerrada por contornos oscuros, sin mirar el color: entra todo lo
     * que no es contorno hasta tocar uno (el pico de Ludicolo, con sus luces y sombras, del mismo tono que el cuerpo).
     */
    flood: z.array(z.tuple([unit, unit])).min(1).optional(),
    /** Croma OKLab mínimo: saca los píxeles grises neutros (los brazos beige de Dusclops, sin el cuerpo gris). */
    minChroma: z.number().min(0).max(1).optional(),
    maxChroma: z.number().min(0).max(1).optional(),
    /** Brillo OKLab máximo: la parte se queda solo con lo más oscuro (las rayas marrones de Linoone). */
    maxLightness: z.number().min(0).max(1).optional(),
    fill: z
      .array(z.union([z.tuple([unit, unit, z.number().positive().max(0.25)]), z.tuple([unit, unit, z.number().positive().max(0.25), z.number().min(0).max(1)])]))
      .min(1)
      .optional(),
    /**
     * Varita que saca: puntos `[x, y, tolerancia?]` sobre un ojo, una boca o una nariz. Sale de la máscara la mancha de color
     * parecido al punto, con la forma que tiene en la imagen (no un círculo). Tolerancia OKLab, por defecto 0,08.
     */
    erase: z.array(z.union([z.tuple([unit, unit]), z.tuple([unit, unit, z.number().positive().max(0.5)])])).min(1).optional(),
    /** Puntos `[x, y]` sobre un parche de la imagen (una mancha de color sin contornos en el medio) que sale entero de la máscara: el hocico y la cola de Tepig, con sus sombras. */
    drop: z.array(z.tuple([unit, unit])).min(1).optional(),
    /**
     * Varita que saca al final: `[x, y, tolerancia?]` sobre una banda de otro tono pegada a la parte (el borde rosa viejo de las alas de Vivillon). Como `erase`,
     * pero corre después de las marcas del usuario: un trazo flojo puede haber pintado un pedazo de la banda y esta varita lo despinta, con la forma que tiene en la imagen.
     */
    peel: z.array(z.union([z.tuple([unit, unit]), z.tuple([unit, unit, z.number().positive().max(0.5)])])).min(1).optional(),
    /** Al final salen las piezas de la máscara con menos de tantos píxeles (a 512 × 512): los restos del borde de un dibujo fino, como los glifos amarillos de Golurk. */
    minPiece: z.number().int().positive().optional(),
    /** Varita que suma: lo mismo, pero la mancha de color parecido al punto entra en la máscara (una sombra de la misma parte). */
    wand: z.array(z.union([z.tuple([unit, unit]), z.tuple([unit, unit, z.number().positive().max(0.5)])])).min(1).optional(),
    /**
     * El usuario marcó con un dibujo dónde está la parte: `data/<franquicia>/source/color-limit/<id>.png` (512 × 512, blanco donde
     * puede estar). Lo que cae afuera del dibujo (agrandado unos píxeles) sale de la máscara, salvo lo que sumen `wand`, `fill` o `flood`; adentro manda el color.
     */
    limit: z.literal(true).optional(),
    /** Las marcas del usuario son trazos flojos (encierran lo que se quiere y algo de lo de alrededor): solo cuentan las manchas que quedan casi enteras adentro de cada trazo. */
    loose: z.literal(true).optional(),
    /** Las marcas `add` son zonas de énfasis, no parches: entra lo del color de la parte que cae adentro, con la forma de la imagen. El número es la diferencia de color (plano a-b de OKLab) que se acepta. */
    tone: z.number().positive().max(0.2).optional(),
    /** Las marcas `add` entran píxel por píxel, sin elegir parches: son marcas calculadas por color desde la propia imagen. */
    literal: z.literal(true).optional(),
    /** Lo que pide la marca `add` no se recorta por quedar del otro lado de un trazo. */
    keepMarks: z.literal(true).optional(),
    /** El pintado no pasa de una línea: saca lo que el cierre de las zonas y el margen dejaron del otro lado de un contorno. */
    contain: z.literal(true).optional(),
    /** Los trazos quedan sin pintar: sale de la máscara todo píxel con brillo OKLab menor que este número, aunque lo pidan las marcas. */
    lines: z.number().positive().max(1).optional(),
    /** Con `lines`, sale además lo que está a esta distancia de un trazo, para que una línea fina se siga viendo. */
    linesGrow: z.number().int().min(1).max(3).optional(),
    /** La máscara es exactamente lo elegido, sin el píxel de margen. */
    tight: z.literal(true).optional(),
    /** Cajas `[x0, y0, x1, y1]` de 0 a 1 donde el cierre de bordes no suma nada: el brillo de un ojo, una nariz oscura. */
    keepOut: z.array(z.tuple([unit, unit, unit, unit])).min(1).optional(),
    /** Sale además el centro de los trazos finos y claros: más oscuro que `below` y al menos `contrast` más oscuro que sus dos lados. */
    thinLines: z.strictObject({ contrast: z.number().positive().max(1), below: z.number().positive().max(1) }).optional(),
    /**
     * Marcas del usuario sobre una captura: `data/<franquicia>/source/color-marks/<id>-add.png` (lo que tiene que estar pintado) y
     * `<id>-remove.png` (lo que no), 512 × 512, blanco donde marcó. Cada parche de la imagen (una mancha de color sin contornos
     * en el medio) entra o sale entero si la marca lo cubre; así el borde sigue la imagen y no el trazo a mano alzada.
     */
    add: z.literal(true).optional(),
    remove: z.literal(true).optional(),
    /** Con `exact`, la parte es solo lo marcado con `add` (el usuario dibujó todo el contorno): no se suma lo que pinta el color. */
    exact: z.literal(true).optional(),
    /** Umbral de fusión de tonos, en grados (por defecto 14). */
    hue: z.number().positive().max(180).optional(),
    /** Colores iniciales del k-means (por defecto 12). */
    k: z.number().int().min(2).max(32).optional(),
    /** Separación fina de los grises (ver `MERGE_FINE`). */
    fine: z.union([z.boolean(), z.literal('strict')]).optional(),
    /** Suma también las manchitas de pocos píxeles del color elegido. */
    spots: z.boolean().optional(),
    /** Color correcto fijado a mano (`#rrggbb`), en lugar del que calcula el script (el usuario lo eligió). */
    answer: z.string().regex(HEX).optional(),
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
    /** Imagen propia del modo Color (sin humo, sin fondo), cuando reemplaza a la de la entidad. */
    image: z.string().regex(/^\/img\/[a-z0-9-]+\/color-base\/[a-z0-9-]+-512\.webp$/).optional(),
    /** Fracción de la figura que cubre la parte. */
    area: unit,
  })
  .strict();

export const colorPartFileSchema = z.array(colorPartSchema);
export type ColorPart = z.infer<typeof colorPartSchema>;
