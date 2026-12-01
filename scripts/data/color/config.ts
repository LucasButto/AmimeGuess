// Configuración del script del modo Color (SPEC "Modo Color"). Lo propio de cada franquicia vive acá y no en el
// código del script, que es genérico.

/** Lo que cambia por franquicia. */
export interface FranchiseColorConfig {
  /** Texto de la parte que lleva cada propuesta nueva; la revisión lo cambia donde no corresponde. */
  readonly defaultPart: string;
  /** Si es true, las propuestas saltan los grupos con tono de piel (ver `SKIN`). */
  readonly excludeSkin: boolean;
}

export const FRANCHISES: Readonly<Record<string, FranchiseColorConfig>> = {
  pokemon: { defaultPart: 'el cuerpo', excludeSkin: false },
  'dragon-ball': { defaultPart: 'la ropa', excludeSkin: true },
  naruto: { defaultPart: 'la ropa', excludeSkin: true },
};

/** Valores por defecto de la segmentación; cada entrada de la fuente puede cambiar `hue` y `k`. */
export const SEGMENT = {
  /** Cantidad de colores iniciales del k-means. */
  k: 12,
  /** Umbral de fusión de tonos, en grados. */
  hue: 14,
  /** Semilla fija del k-means: dos corridas dan el mismo resultado. */
  seed: 0x5eed,
  /** Se agrupa uno de cada `stride` píxeles válidos; después se asignan todos. */
  stride: 3,
  /** Píxeles con alfa mayor que esto entran en el agrupamiento. */
  solidAlpha: 200,
  /** Píxeles con alfa mayor que esto son la figura (área y semillas). */
  figureAlpha: 127,
  /** Radio, en píxeles, de la apertura que separa los trazos finos (contorno) de las zonas oscuras anchas. */
  strokeRadius: 2,
  /** Margen, en píxeles, que la máscara suma sobre el borde suavizado. */
  margin: 2,
  /** Una pieza de un grupo con menos que esta fracción de los píxeles válidos se descarta como ruido. */
  minPiece: 0.003,
  /** Un grupo con menos que esta fracción de los píxeles válidos no es una zona. */
  minRegion: 0.004,
  /**
   * Una pieza chica del color elegido (más chica que `minPiece`, por ejemplo la mancha de la cola de Fuecoco) entra igual
   * en la máscara si tiene al menos esta fracción de los píxeles válidos: la máscara cubre todo lo que tiene ese color.
   */
  minSpot: 0.001,
} as const;

/**
 * Fusión de grupos: dos centros con croma mayor que `colored` se juntan si su tono difiere menos que el umbral, su
 * brillo menos que `lightness` y su croma menos que `chroma`; dos con croma menor que `colored`, si su brillo difiere
 * menos que `grayLightness`. El prototipo usaba 0,05 para `colored` y dejaba partidos los violetas suaves de Gengar.
 */
export const MERGE = { colored: 0.03, lightness: 0.25, chroma: 0.07, grayLightness: 0.12 } as const;

/** Cuándo un píxel oscuro puede ser contorno: brillo y croma OKLab por debajo de esto. */
export const DARK = { L: 0.35, C: 0.06 } as const;

/**
 * Negro puro: el color de la zona tiene brillo OKLab menor que `L` y croma menor que `C`. Se rechaza siempre.
 * Calibrado con Dragon Ball (sesión 35): el pelo de Gohan da brillo 0,235 y croma 0,006 (negro); el traje azul
 * oscuro de Vegeta, brillo 0,245 y croma 0,065 (no es negro, tiene tinte).
 */
export const PURE_BLACK = { L: 0.26, C: 0.02 } as const;

/**
 * Tono de piel en OKLab (sobre el color de la zona). Lo que la separa de la ropa naranja es el croma: la piel
 * anime ronda 0,05 a 0,13 y un gi naranja 0,15 a 0,19, con casi el mismo tono. Calibrado con Dragon Ball
 * (sesión 35): la piel de Vegeta tiene tono 81°, la sombra de piel de Mr. Satán croma 0,125 y la piel muy clara de
 * Androide 18 croma 0,027; el gi de Krilin, croma 0,152; el pelo rubio de Androide 18, tono 95°.
 */
export const SKIN = { hueMin: 40, hueMax: 85, chromaMin: 0.02, chromaMax: 0.135, lightnessMin: 0.45 } as const;

/** Reglas de validez de una parte (SPEC "Modo Color"). */
export const RULES = {
  /**
   * Croma mediano mínimo de una parte de color. Bajado de 0,06 a 0,04 en la sesión 35 (aprobado el 2026-11-30): el
   * arte oficial de Pokémon es suave, el azul de Lucario da 0,057 y el violeta de Gengar 0,05, y los grises y negros
   * quedan por debajo de 0,02.
   */
  minChroma: 0.04,
  /** Fracción mínima de la figura que tiene que cubrir una parte. */
  minArea: 0.02,
  /** Peso máximo de una máscara, en bytes. */
  maxMaskBytes: 6 * 1024,
} as const;
