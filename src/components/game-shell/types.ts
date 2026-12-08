/**
 * CONTRATO DE MOTOR
 * =================
 *
 * `GameShell` es el marco que comparten todos los juegos de una franquicia
 * (SPEC 9). Resuelve lo que no depende del motor y se lo entrega ya resuelto:
 *
 *   - los filtros por serie (parámetro `s` de la URL > localStorage > todas),
 *     con su panel y el botón de copiar link;
 *   - el número de día, con el reinicio a medianoche de Argentina;
 *   - la navegación entre los modos de la franquicia, con "resuelto hoy";
 *   - las estadísticas y la racha, que suma al terminar una partida;
 *   - el "Cómo se juega", la cuenta regresiva y el "Ayer fue…";
 *   - el resumen del resultado y el botón "Compartir resultado".
 *
 * Para integrarse, un motor le da al marco (ver `GameShellProps`):
 *
 *   1. `poolSize` y `minimumPool`: cuántas opciones quedan elegibles con las
 *      series activas y el mínimo para jugar (regla 6 de la SPEC). Si no
 *      alcanza, el marco muestra el aviso y no monta el juego.
 *   2. `yesterday`: la respuesta de ayer para la misma combinación de filtros.
 *   3. `help`: el contenido del "Cómo se juega" propio del motor. El marco le
 *      agrega al final lo común a todos (reto diario y filtros).
 *   4. `children`: una función que recibe la `GameSession` y devuelve el
 *      juego. El marco lo vuelve a montar solo cuando cambia la combinación de
 *      filtros o el día, así que el motor no tiene que reaccionar a eso.
 *
 * Y el juego tiene que cumplir estas reglas con la `GameSession` que recibe:
 *
 *   a. Guarda su partida con `writeState` (src/engine/storage.ts) bajo el
 *      contexto `{ franchise, mode, filterKey, day }` de la sesión, con
 *      `result` en `'playing' | 'won' | 'lost'`. El marco la lee para marcar
 *      "resuelto hoy" en la navegación. Mayor o Menor guarda además su récord
 *      infinito en la clave independiente documentada en SPEC 6.
 *   b. Llama a `session.onFinish(report)` cuando el reto termina, con un
 *      `FinishReport`:
 *        - al terminar la partida: `fresh: true`. El marco suma la partida a
 *          las estadísticas y a la racha, una sola vez;
 *        - al montarse con una partida que ya estaba terminada (por ejemplo,
 *          al recargar): `fresh: false`. El marco muestra el resumen sin
 *          volver a sumarla.
 *   c. Aporta al texto compartido solo la `grid` del reporte: una línea de
 *      emojis por intento, en orden, hecha de colores. Nunca nombres, ni la
 *      respuesta, ni nada que la revele. La respuesta va aparte, en `answer`:
 *      el marco la muestra en pantalla al terminar, pero no entra al texto.
 *      La grilla usa las marcas de `SHARE_MARKS` (acierto, parcial, error),
 *      que el marco cambia por los emojis del tema al compartir (sesión 15).
 *      Un motor cuyos cuadrados son otra cosa (los colores de los grupos de
 *      Conexiones) declara `gridKind: 'colors'` y su grilla va tal cual.
 *   d. Lee `window` y `localStorage` con libertad: el marco monta el juego
 *      solo en el cliente, después de la hidratación.
 *
 * Resultados con puntaje. Mayor o Menor se completa al llegar a diez aciertos en
 * el normal y se pierde al agotar `try` fallos (uno por defecto). El infinito no tiene tope de rondas.
 * Para eso:
 *
 *   e. Declara `resultKind: 'score'` en `GameShellProps` (por defecto es
 *      `'attempts'`). El marco lo usa para el resumen, las estadísticas y el
 *      texto compartido.
 *   f. Al terminar reporta `score` (los aciertos) y el resultado real en `won`.
 *      Guarda `result: 'won' | 'lost'`; las derrotas no suman victorias ni racha
 *      de días. Las estadísticas guardan el puntaje donde otros modos guardan intentos.
 *   g. `answer.label` es una frase libre (no "Era X.") que el marco muestra tal
 *      cual; puede ir vacía. `grid` es una línea de cuadrados por cada 10 jugadas
 *      (🟩 acierto, 🟥 el error final), no una línea por intento.
 *
 * Versus (docs/versus/02-arquitectura.md, "Contrato con los motores"). Sin sala, la
 * sesión no trae `versus` ni `onProgress` y nada de esto cambia el juego:
 *
 *   h. Después de cada intento, el juego llama a `session.onProgress?.(…)` con lo
 *      que se puede mostrar a los rivales: intentos y, si el modo los tiene, errores
 *      y puntaje. Nunca qué se intentó.
 *   i. Con `versus.unlimited` no hay límite de intentos ni de fallos: la partida
 *      termina solo al resolverla (o desde afuera, con `stop`). Las ayudas y los
 *      niveles de imagen siguen el ritmo del límite normal y, al pasarlo, quedan en
 *      su último nivel. El contador muestra solo la cuenta ("Intento 7").
 *   j. Con `versus.stop`, la partida termina desde afuera en el acto: `timeUp` (se
 *      acabó el tiempo) la bloquea, muestra la respuesta y reporta `won: false` con
 *      `timedOut: true`; `won` la termina como ganada (fin anticipado de Mayor o
 *      Menor). Mayor o Menor y Estadísticas leen además sus reglas propias del
 *      bloque `versus` (meta, fallos perdonados, combinaciones fijas, objetivo).
 */

import type { ReactNode } from 'react';
import type { DailyContext } from '@/engine/daily';

/**
 * Cómo se mide el resultado de un modo: en `attempts` (intentos hasta acertar,
 * menos es mejor) o en `score` (aciertos seguidos, más es mejor).
 */
export type ResultKind = 'attempts' | 'score';

/** Un modo de la franquicia en la navegación. */
export interface ModeLink {
  readonly slug: string;
  readonly name: string;
  /** `false` si todavía no se puede jugar: se muestra apagado, con "próximamente". */
  readonly available: boolean;
}

/** La franquicia, con lo que el marco necesita para filtros y textos. */
export interface ShellFranchise {
  readonly slug: string;
  readonly name: string;
  /** Ids de serie en orden canónico. */
  readonly series: readonly string[];
  readonly seriesLabels: Readonly<Record<string, string>>;
  /** Un dato más de cada serie para los chips, desde `sm` (ver `FranchiseConfig.seriesDetails`). */
  readonly seriesDetails?: Readonly<Record<string, string>>;
  /** Cómo se llaman las series de la franquicia (ver `FranchiseConfig.versusSeriesWords`); sin esto, "series". */
  readonly versusSeriesWords?: { readonly short: string; readonly plural: string };
}

/** Una respuesta del reto, lista para mostrar: la de hoy al terminar, o la de ayer. */
export interface AnswerInfo {
  readonly label: string;
  /** Algo más que acompaña a la respuesta en el resultado, después de un guión (el nombre del jutsu, por ejemplo). */
  readonly detail?: string;
  /** Imagen de la respuesta, ver `ContentImage`. */
  readonly imageStem?: string;
  /** Un dato que explica la respuesta ("El dato"): en el teléfono va en la hoja del resultado, donde si no se perdería. */
  readonly note?: { readonly title: string; readonly text: string };
}

/** Lo que el motor le avisa al marco cuando la persona termina el reto del día. */
export interface FinishReport {
  readonly title?: string;
  readonly answerIsSentence?: boolean;
  readonly won: boolean;
  /** Intentos usados. En un modo de puntaje, las jugadas hechas (los aciertos más el error final). */
  readonly attempts: number;
  /** Solo en modos de puntaje (`resultKind: 'score'`): los aciertos seguidos. */
  readonly score?: number;
  /** La respuesta de hoy: el marco la muestra arriba, en el resumen, junto al botón de compartir. */
  readonly answer: AnswerInfo;
  /** Una línea de emojis por intento, en orden (en los modos de puntaje, ver la regla g). Solo colores: no puede revelar la respuesta. */
  readonly grid: readonly string[];
  /**
   * `true`: la partida terminó ahora y hay que sumarla a las estadísticas.
   * `false`: ya estaba terminada y se restauró al abrir la página.
   */
  readonly fresh: boolean;
  /**
   * Solo diseño de app: cuánto espera el marco antes de bajar solo hasta el resumen, para que se lea lo último que mostró
   * el juego (por ejemplo, los dos valores de una comparación). Sin esto, `RESULT_SETTLE_MS`.
   */
  readonly settleMs?: number;
  /** El juego termina en su propia pantalla de resultado: el marco no baja la página hasta el resumen. */
  readonly keepScroll?: boolean;
  /** Espera antes de abrir automáticamente la hoja móvil de un resultado recién terminado. */
  readonly sheetDelayMs?: number;
  /** Versus, Estadísticas: el total de cada combinación, en orden. */
  readonly scores?: readonly number[];
  /**
   * El resumen del resultado en lugar del de siempre ("Lo resolviste en N intentos"), para un modo que no se mide en
   * intentos (por ejemplo, un promedio de puntajes). La racha se sigue mostrando aparte.
   */
  readonly summary?: string;
  /** La línea del resultado en el texto para compartir, en lugar de la de intentos. Sin la respuesta, igual que la grilla. */
  readonly shareLine?: string;
  /** Versus: la partida terminó porque se acabó el tiempo (`versus.stop: 'timeUp'`). */
  readonly timedOut?: boolean;
  /** Se terminó con Rendirse (o por tiempo agotado, que también pasa por ahí): el versus lo distingue de un fallo. */
  readonly surrendered?: boolean;
}

/** Lo que un juego deja ver a los rivales después de cada intento (regla h). */
export interface VersusProgress {
  readonly attempts: number;
  readonly errors?: number;
  readonly score?: number;
}

/** Las reglas de una partida de versus que leen los motores (reglas i y j). Genérico: no nombra franquicias. */
export interface VersusRules {
  /** Intentos y fallos sin límite: la partida termina solo al resolverla (o por fuera, con `stop`). */
  readonly unlimited?: boolean;
  /** Mayor o Menor: errores perdonados; con esto la secuencia es infinita y no hay tope de 10. */
  readonly forgivenErrors?: number;
  /** Mayor o Menor: se resuelve al llegar a esta cantidad de aciertos (los errores no terminan). */
  readonly targetScore?: number;
  /** Estadísticas: cantidad fija de combinaciones; superar el nivel no termina antes. */
  readonly fixedAttempts?: number;
  /** Estadísticas: se resuelve en la primera combinación que supera este total. */
  readonly targetTotal?: number;
  /**
   * El servidor terminó la partida desde afuera: `won` (fin anticipado de Mayor o Menor) o `timeUp`
   * (se acabó el tiempo). El motor se bloquea, muestra la respuesta y reporta el final.
   */
  readonly stop?: 'won' | 'timeUp';
}

/** Lo que el marco le da al juego. */
export interface GameSession {
  /** Intentos totales (o fallos permitidos en comparación y grupos). */
  readonly attemptLimit?: number;
  /** Partida extra que no cuenta para estadísticas diarias. */
  readonly practice?: boolean;
  readonly franchise: string;
  readonly mode: string;
  /** Número de día del reto, ver `getDay`. */
  readonly day: number;
  /**
   * Clave de filtro canónica (`all`, `g1.g2`…). Si el motor declaró una `variant` (por ejemplo, una dificultad), lleva
   * al final `~<variante>`: así cada variante es otra partida y guarda su estado y su reto por separado.
   */
  readonly filterKey: string;
  /**
   * Series activas, en orden canónico.
   */
  readonly active: readonly string[];
  readonly onFinish: (report: FinishReport) => void;
  /** Solo dentro de una sala de versus (reglas i y j). */
  readonly versus?: VersusRules;
  /** Solo dentro de una sala de versus: llamado después de cada intento (regla h). */
  readonly onProgress?: (progress: VersusProgress) => void;
}

export interface GameShellProps {
  readonly franchise: ShellFranchise;
  readonly mode: { readonly slug: string; readonly name: string };
  /** Todos los modos de la franquicia, en orden. */
  readonly modes: readonly ModeLink[];
  /** Cómo se mide el resultado de este modo. Por defecto, `attempts`. */
  readonly resultKind?: ResultKind;
  /**
   * De qué está hecha la grilla para compartir: `marks` (acierto, parcial, error; se cambian por los
   * emojis del tema) o `colors` (cuadrados con otro significado, que van tal cual). Por defecto, `marks`.
   */
  readonly gridKind?: 'marks' | 'colors';
  /** Mínimo de opciones elegibles para poder jugar. */
  readonly minimumPool: number;
  /** Cuántas opciones quedan elegibles con estas series activas. */
  readonly poolSize: (active: readonly string[]) => number;
  /**
   * Si el contador de posibles cuenta otra cosa que `poolSize` (los jutsus o las técnicas y no los personajes), cuántos hay con los filtros
   * actuales. Con esto, el mínimo para jugar se mide con este número; `poolSize` queda para los intentos.
   */
  readonly displayCount?: (active: readonly string[]) => number;
  /**
   * La respuesta de ayer para la misma combinación de filtros. Recibe el
   * contexto de HOY (`ctx.day` es el día actual); el motor resta uno.
   * `null` si no corresponde.
   */
  readonly yesterday: (ctx: DailyContext, active: readonly string[]) => AnswerInfo | null;
  /** Contenido del "Cómo se juega" propio del motor. */
  readonly help: ReactNode;
  /**
   * Una variante de la partida que elige quien juega (una dificultad, por ejemplo). Cada variante es otra partida:
   * el marco vuelve a montar el juego y reinicia el resumen al cambiarla, y la `filterKey` de la sesión la incluye.
   * Sin variante (la de siempre), nada cambia. Las estadísticas y la racha son de todo el modo.
   */
  readonly variant?: string;
  /**
   * Algo que va arriba del juego y que no se vuelve a montar al cambiar de variante (el selector de dificultad):
   * recibe cuántos hay con los filtros de ahora y el día de la partida (el de hoy o el del modo infinito).
   */
  /** `inSheet`: se dibuja dentro de la hoja "Configurar partida" del teléfono (ahí puede partirse en secciones). */
  readonly beforeGame?: (info: { readonly remaining: number; readonly day: number; readonly inSheet: boolean }) => ReactNode;
  /** El juego. */
  readonly children: (session: GameSession) => ReactNode;
}
