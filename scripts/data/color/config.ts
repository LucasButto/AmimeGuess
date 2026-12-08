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
  /** Distancia OKLab máxima al color de la parte para que un píxel sin zona del margen entre en la máscara. */
  marginDistance: 0.1,
  /** Una pieza de un grupo con menos que esta fracción de los píxeles válidos se descarta como ruido. */
  minPiece: 0.003,
  /** Un grupo con menos que esta fracción de los píxeles válidos no es una zona. */
  minRegion: 0.004,
  /**
   * Una pieza chica del color elegido (más chica que `minPiece`, por ejemplo la mancha de la cola de Fuecoco) entra igual
   * en la máscara si tiene al menos esta fracción de los píxeles válidos: la máscara cubre todo lo que tiene ese color.
   */
  minSpot: 0.001,
  /** Con `spots: true` en la fuente: píxeles que necesita una manchita del color elegido para entrar (los costados del cinturón de Machoke). */
  minTinySpot: 12,
} as const;

/**
 * Fusión de grupos: dos centros con croma mayor que `colored` se juntan si su tono difiere menos que el umbral, su
 * brillo menos que `lightness` y su croma menos que `chroma`; dos con croma menor que `colored`, si su brillo difiere
 * menos que `grayLightness`. El prototipo usaba 0,05 para `colored` y dejaba partidos los violetas suaves de Gengar.
 */
export const MERGE = { colored: 0.03, lightness: 0.25, chroma: 0.07, grayLightness: 0.12 } as const;

/** La fusión con `fine: true` en la fuente: separa grises de brillo parecido (el cuerpo y las vendas de Hitmonlee). */
/** Color predominante (`dominantColor`): ancho de las casillas de brillo OKLab y mínimo de un pico frente al más alto. */
export const DOMINANT = { L: 0.04, peak: 0.5 } as const;

export const MERGE_FINE = { colored: 0.012, lightness: 0.25, chroma: 0.07, grayLightness: 0.06 } as const;

/** La fusión con `fine: "strict"`: además separa colores del mismo tono con distinta saturación o brillo (el aro crema y la piel
 * amarilla de Shuckle, las rayas oscuras de Swinub). Parte más el sombreado, así que a veces pide una semilla más. */
export const MERGE_STRICT = { ...MERGE_FINE, chroma: 0.04, lightness: 0.06 } as const;

/**
 * Con `contain` en la fuente, el pintado no pasa de una línea. `lineL` es el brillo OKLab por debajo del cual un píxel corta
 * el paso (en una parte oscura baja hasta `lineGap` por debajo de su color). Del otro lado solo queda lo que está a menos de
 * `same` del color de la parte, o es de su mismo tono (a menos de `toneHue` grados, con al menos `toneChroma` de su croma y
 * sin ser oscuro; no vale para partes grises). Solo salen píxeles con brillo desde `clearL`: los medios tonos son parte del
 * trazo o de un borde sin contorno.
 */
export const CONTAIN = { lineL: 0.5, lineGap: 0.15, clearL: 0.6, same: 0.05, toneChroma: 0.6, toneHue: 15 } as const;

/** Cuándo un píxel oscuro puede ser contorno: brillo y croma OKLab por debajo de esto. */
export const DARK = { L: 0.35, C: 0.06 } as const;

/** Cierre de bordes (`closeEdges`). Distancias y tamaños en píxeles a 512; colores en OKLab. */
export const EDGES = {
  /** Es trazo lo más oscuro que `ink`; en una parte oscura baja hasta `inkBelow` por debajo de su brillo, sin pasar de `inkMin`. */
  ink: 0.3,
  inkMin: 0.17,
  inkBelow: 0.14,
  /** Centro de línea fina: más oscuro que `ridgeBelow` y que sus dos lados por un salto (según el brillo de la parte). */
  ridgeBelow: 0.47,
  ridgeRiseMin: 0.075,
  ridgeRiseMax: 0.12,
  /** Una pieza suelta se mira si algún píxel está a `near` de lo pintado, y de ella entra solo lo que está a `reach`. */
  near: 4,
  reach: 6,
  /** Entra entera una pieza de hasta `pocket` píxeles, o una tira de hasta `strip` que no entre más de `stripDepth`. */
  pocket: 70,
  strip: 450,
  stripDepth: 2,
  /** Fracción de la pieza que tiene que ser del color de la parte. */
  share: 0.7,
  /** Cuántos píxeles pintados cercanos dan el color de referencia. */
  samples: 14,
  /** Diferencia de brillo y de color (plano a-b) para contar como el mismo tono. */
  sameLightness: 0.085,
  sameColor: 0.034,
  /** Hasta dónde llega una sombra, del color de la parte (0) al trazo (1). */
  shadeMax: 0.75,
  /** Un brillo entra si la pieza tiene hasta tantos píxeles y esta fracción es color de la parte o mezcla con blanco. */
  highlightPixels: 90,
  highlightShare: 0.85,
  /**
   * Lo que entra más claro que la parte por más que `lighter` tiene que llegar a su interior (a lo sumo a `inward`
   * píxeles, sin cruzar nada más oscuro que ella por más de `bodyDrop`) o ser una tira fina (se mira hasta `path`).
   */
  lighter: -0.04,
  bodyDrop: 0.15,
  inward: 3,
  path: 8,
  /** Gris o negro más oscuro que `darkBelow` y que la parte por `darkDrop`: no es su sombra. */
  darkBelow: 0.42,
  darkDrop: 0.22,
  /** Pasadas del resto de borde en las piezas grandes. */
  rimPasses: 2,
  /**
   * Cruce de líneas (`acrossLines`), en dos pasadas cuyo resultado se junta: una con el trazo de siempre y otra donde además
   * es trazo lo más oscuro que `barrier` (y que lo oscuro de la parte por `barrierBelow`). Una región separada por trazos, de
   * al menos `foreignMin` píxeles y pintada en menos de `foreignShare`, es otra cosa. Una orilla pintada ahí sin cuerpo
   * (píxeles a más de `deep` del trazo: menos que `deepMin` o que la fracción `deepShare`) sale entera si la fracción
   * `foreignPiece` de sus píxeles está `foreignRatio` veces más cerca del color sin pintar de la región (mirado hasta
   * `regionReach`) que del color de la parte (hasta `partReach`).
   */
  barrier: 0.42,
  barrierBelow: 0.22,
  foreignMin: 12,
  foreignShare: 0.3,
  deep: 3,
  deepMin: 4,
  deepShare: 0.25,
  partReach: 9,
  regionReach: 6,
  foreignRatio: 0.7,
  foreignPiece: 0.6,
  /**
   * Hilos del otro lado de un trazo (última pasada de `acrossLines`, sin mirar el color). Las regiones se separan con lo más
   * oscuro que `sliverWall` y que el brillo mediano de la parte por `sliverBelow`; si ese corte queda bajo `sliverFloor`
   * (parte muy oscura) no se mira. En una región de al menos `sliverRegion` píxeles pintada en menos de `sliverShare`, sale
   * una pieza pintada de hasta `sliver` píxeles, sin ningún bloque de 3 × 3, toda a `sliverReach` o menos de un trazo, con tinta (más oscura que
   * `sliverInk`) a esa distancia y con la fracción `sliverBehind` de sus píxeles a `sliverCross` o menos del interior
   * pintado, con la tinta en el medio (de ahí cruzó).
   */
  sliverWall: 0.5,
  sliverBelow: 0.14,
  sliverFloor: 0.22,
  sliverInk: 0.34,
  sliverRegion: 60,
  sliverShare: 0.2,
  sliver: 40,
  sliverReach: 2,
  sliverCross: 9,
  sliverBehind: 0.6,
} as const;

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
  /**
   * Una parte gris o pálida vale si las partes de color del personaje son más chicas que esto (aprobado por el usuario el
   * 2026-11-30): el cuerpo de Haunter o de Machamp y no la lengua o la hebilla.
   */
  grayAlternativeArea: 0.08,
  /** Mínimo de área de una parte con `small: true` (un ojo que eligió el usuario). */
  minSmallArea: 0.003,
  /** Brillo OKLab desde el que un píxel deja pasar el relleno por región (`flood`): lo más oscuro es contorno. */
  floodBarrier: 0.55,
  /** Dentro de un círculo `cut`, sale de la máscara el píxel cuya distancia OKLab al color de la zona supera esto. */
  cutDistance: 0.1,
  /** Dentro de un círculo `fill`, entra en la máscara el píxel no oscuro a esta distancia OKLab o menos del color de la zona. */
  fillDistance: 0.2,
  /** Tolerancia OKLab de la varita (`erase` y `wand` en la fuente) frente al color del punto. */
  wandTolerance: 0.08,
  /** Salto máximo de color OKLab entre dos píxeles vecinos para que sigan siendo el mismo parche (marcas `add` y `remove`). */
  patchStep: 0.035,
  /** Fracción de un parche que tiene que cubrir una marca para que el parche entre o salga entero. */
  patchVote: 0.5,
  /** Fracción de una marca que tiene que caer en un solo parche para que ese parche entre o salga entero (marcas chicas sobre un parche grande). */
  patchMarkShare: 0.3,
  /** Un parche más grande que esto (veces el área de la marca) no entra entero por una marca chica: solo lo que la rodea. */
  patchGrow: 8,
  /** Cuánto se agranda la marca, en píxeles, para tomar lo que la rodea de un parche enorme. */
  patchReach: 4,
  /** Marcas flojas (`loose`): solo se pintan los píxeles de las manchas votadas cuyo tono queda a esta distancia (grados) del de la parte... */
  looseHue: 18,
  /** ...y que tienen al menos este croma (así el trazo flojo que encierra algo celeste o gris no lo pinta). */
  looseChroma: 0.02,
  /** Marcas de énfasis (`tone`): cuánto se agranda la marca, en píxeles... */
  toneReach: 2,
  /** ...y cuánto puede cambiar el brillo de un píxel de la marca respecto de una zona elegida para entrar (la sombra del mismo color). */
  toneLightness: 0.35,
  /** Fracción mínima de la figura que tiene que cubrir una parte. */
  minArea: 0.015,
  /** Peso máximo de una máscara, en bytes. */
  maxMaskBytes: 8 * 1024,
} as const;
