// npm run check:responsive
//
// Abre cada ruta registrada en los 8 viewports de referencia de la SPEC (9.1),
// falla si la página se desborda en horizontal y guarda una captura por ruta y
// viewport en .screenshots/ (ignorada por git). Además falla si hay errores en
// consola (por ejemplo de hidratación), solicitudes a /_next/image, o botones y
// enlaces de menos de 44 × 44 px en los viewports de teléfono. Una combinación
// que falla por net::ERR_NO_BUFFER_SPACE (sockets agotados en Windows) se
// reintenta hasta dos veces antes de contarla.
//
// Usa el build de producción: correr antes `npm run build`. Levanta su propio
// servidor (`next start`) en un puerto libre; con BASE_URL=http://… usa uno ya
// levantado en vez de eso.
//
// Cada sesión que agrega pantallas suma sus rutas a ROUTES.

import { readFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import { launchBrowser, startServer } from './browser.ts';
import { getDay } from '../src/engine/day.ts';
import { stateKey, statsKey } from '../src/engine/storage.ts';

// El motor importa sus módulos sin extensión (como pide Next): para usar `pickDaily` desde Node, se resuelven
// esas rutas relativas agregando `.ts`.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.') && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});
const { pickDaily } = (await import('../src/engine/daily.ts')) as typeof import('../src/engine/daily.ts');

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, '.screenshots');

// --- Qué se revisa ----------------------------------------------------------

/** Los 8 viewports de referencia (SPEC 9.1). */
const VIEWPORTS = [
  { name: '360x640', width: 360, height: 640 },
  { name: '390x844', width: 390, height: 844 },
  { name: '844x390', width: 844, height: 390 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '2560x1440', width: 2560, height: 1440 },
  { name: '3840x2160', width: 3840, height: 2160 },
] as const;

interface Viewport {
  name: string;
  width: number;
  height: number;
}

interface RouteCheck {
  /** Nombre de la carpeta de capturas. */
  name: string;
  path: string;
  /** La página responde 404 a propósito (la 404 propia): el aviso del navegador por ese estado no es un error. */
  expectNotFound?: boolean;
  /** `localStorage` a precargar antes de abrir la página (por ejemplo, una partida empezada). */
  storage?: Record<string, string>;
  /** Selector que indica que la página terminó de armarse. Sin él, se espera a que la red se aquiete. */
  ready?: string;
  /**
   * Pasos previos a medir y fotografiar, como abrir un modal. Puede devolver
   * problemas propios de la pantalla (por ejemplo, un modal que no ocupa todo el teléfono).
   * Con esto la captura es de lo que se ve en pantalla, no de la página entera.
   */
  before?: (page: Page, context: { phone: boolean }) => Promise<string[]>;
  /**
   * Comprobaciones propias de la pantalla que no cambian la captura (que sigue siendo
   * de la página entera): por ejemplo, que dos elementos entren juntos en la pantalla.
   */
  check?: (page: Page, context: { phone: boolean }) => Promise<string[]>;
}

const GAME_READY = '[data-game-ready="true"]';

/** Una partida con intentos ya hechos (de Pokémon salvo que se diga otra franquicia), para probar la tabla llena o la imagen a medio revelar. */
function seededGame(filterKey: string, attempts: string[], mode = 'clasico', franchise = 'pokemon'): Record<string, string> {
  const key = stateKey({ franchise, mode, filterKey, day: getDay(new Date()) });
  return { [key]: JSON.stringify({ attempts, result: 'playing' }) };
}

const SIX_ATTEMPTS = ['gyarados', 'mr-mime', 'snorlax', 'mewtwo', 'charizard', 'pikachu'];

/** Tres fallos con todas las series activas (1025 posibles): casi seguro que ninguno es la respuesta del día. */
const THREE_MISSES = ['gyarados', 'snorlax', 'mewtwo'];

/** Estadísticas de ejemplo con partidas ganadas y una racha vigente, para el modal de estadísticas. */
function seededStats(): Record<string, string> {
  const today = getDay(new Date());
  return {
    [statsKey('pokemon', 'clasico')]: JSON.stringify({
      played: 17,
      won: 15,
      distribution: { '3': 1, '5': 2, '6': 4, '8': 3, '9': 2, '12': 1, '16': 1, '27': 1 },
      currentStreak: 4,
      maxStreak: 9,
      lastWonDay: today,
    }),
  };
}

/** Estadísticas de Mayor o Menor: un modo de puntaje, con la distribución por aciertos seguidos (incluido el 0). */
function seededScoreStats(): Record<string, string> {
  const today = getDay(new Date());
  return {
    [statsKey('pokemon', 'mayor-o-menor')]: JSON.stringify({
      played: 12,
      won: 12,
      distribution: { '0': 3, '1': 2, '2': 2, '4': 2, '7': 2, '14': 1 },
      currentStreak: 3,
      maxStreak: 5,
      lastWonDay: today,
    }),
  };
}

/** Todos los Pokémon de g6: jugados como intentos, la partida queda ganada (con una tabla larga). */
function wholeGeneration(series: string): string[] {
  const entities = JSON.parse(readFileSync(path.join(ROOT, 'data', 'pokemon', 'entities.json'), 'utf8')) as Array<{
    id: string;
    series: string[];
  }>;
  return entities.filter((entity) => entity.series.includes(series)).map((entity) => entity.id);
}

/** Abre un modal desde la barra del juego y comprueba cómo se ve en un teléfono. */
async function openDialog(page: Page, buttonName: string, { phone }: { phone: boolean }): Promise<string[]> {
  const target = page.getByRole('button', { name: buttonName });
  // Cómo se juega, Estadísticas y Ajustes viven en el menú de acciones (un popover): se abre primero si está cerrado.
  if (!(await target.isVisible())) await page.getByRole('button', { name: 'Ayuda y opciones del juego' }).click();
  await target.click();
  return checkOpenDialog(page, { phone });
}

/** La Pokédex del selector de Pokémon (modal ancho con una grilla): se abre desde el botón del intento. */
async function openPicker(page: Page, { phone }: { phone: boolean }): Promise<string[]> {
  await page.locator('[data-picker-open]').click();
  const problems = await checkOpenDialog(page, { phone });
  const cells = await page.locator('dialog[open] button[data-pokemon]').count();
  if (cells === 0) problems.push('la Pokédex no muestra ningún Pokémon');
  return problems;
}

/** Con un modal ya abierto: que el botón de cerrar se alcance y, en un teléfono, que ocupe toda la pantalla. */
async function checkOpenDialog(page: Page, { phone }: { phone: boolean }): Promise<string[]> {
  await page.waitForSelector('dialog[open]');
  const box = await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]')!.getBoundingClientRect();
    const footerButton = document.querySelector('dialog[open] footer button')!.getBoundingClientRect();
    // En el diseño de app el "Cerrar" del pie se va y queda la ✕ del encabezado (con el nombre accesible "Cerrar").
    const headerClose = document.querySelector('dialog[open] header button[aria-label="Cerrar"]')?.getBoundingClientRect();
    const close = footerButton.height > 0 || !headerClose ? footerButton : headerClose;
    return {
      footerHidden: footerButton.height === 0,
      width: dialog.width,
      height: dialog.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      closeTop: close.top,
      closeHeight: close.height,
      closeBottom: close.bottom,
    };
  });

  const problems: string[] = [];
  if (box.closeHeight === 0) problems.push('el modal no tiene ningún botón de cerrar visible');
  if (box.closeBottom > box.viewportHeight + 0.5 || box.closeTop < 0) {
    problems.push('el botón de cerrar del modal queda fuera de la pantalla');
  }
  if (phone) {
    if (Math.abs(box.width - box.viewportWidth) > 1 || Math.abs(box.height - box.viewportHeight) > 1) {
      problems.push(
        `el modal no ocupa toda la pantalla del teléfono: ${Math.round(box.width)}×${Math.round(box.height)} en ${box.viewportWidth}×${box.viewportHeight}`,
      );
    }
    // Zona del pulgar: el botón de cerrar tiene que estar en la mitad de abajo de la pantalla (salvo con la ✕ del
    // encabezado, que reemplaza al "Cerrar" del pie y se alcanza también con Escape).
    if (!box.footerHidden && (box.closeTop + box.closeBottom) / 2 < box.viewportHeight / 2) {
      problems.push('el botón de cerrar del modal no está en la mitad inferior de la pantalla (zona del pulgar)');
    }
  }
  return problems;
}

/**
 * Los modos de imagen: el marco de la imagen y el campo de texto tienen que entrar juntos en la
 * pantalla, o sea que su altura sumada no supera la de la ventana. (Para llegar hasta ahí la página
 * se desplaza: arriba van la navegación, la barra y los filtros del marco común.)
 */
async function imageFitsWithField(page: Page): Promise<string[]> {
  const box = await page.evaluate(() => {
    // En el teléfono el campo vive en la barra inferior (fuera de la zona del juego): se toma el primero que tenga caja.
    const field = Array.from(document.querySelectorAll('input[role="combobox"], [data-picker-open]'))
      .map((element) => element.getBoundingClientRect())
      .find((rect) => rect.width > 0 && rect.height > 0);
    const frame = document.querySelector('[data-game-ready] img, [data-game-ready] video')?.parentElement?.getBoundingClientRect();
    if (!field || !frame) return null;
    return {
      top: Math.min(field.top, frame.top),
      bottom: Math.max(field.bottom, frame.bottom),
      left: frame.left,
      right: frame.right,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
    };
  });
  if (!box) return ['no se encontró la imagen del reto o el campo de texto'];
  const problems: string[] = [];
  if (box.bottom - box.top > box.viewportHeight + 0.5) {
    problems.push(
      `la imagen y el campo no entran juntos en la pantalla: miden ${Math.round(box.bottom - box.top)} px y la ventana, ${box.viewportHeight} px`,
    );
  }
  if (box.left < -0.5 || box.right > box.viewportWidth + 0.5) problems.push('la imagen se sale de la pantalla en horizontal');
  return problems;
}

/**
 * Ids de Pokémon (o de otra franquicia, si se dice) que nunca pueden ser la respuesta de un modo con
 * contenido propio porque no tienen contenido de ese tipo: fallos seguros para sembrar una partida a
 * medias, sea cual sea el día.
 */
// `exclude`: quien no tiene contenido propio pero comparte uno ajeno (Konohamaru usa el Rasengan de Naruto) y sí acierta ese día.
function neverAnswers(contentKind: string, count: number, franchise = 'pokemon', entitiesFile = 'entities.json', exclude: readonly string[] = []): string[] {
  const read = (file: string) => JSON.parse(readFileSync(path.join(ROOT, 'data', franchise, file), 'utf8')) as unknown[];
  const entities = read(entitiesFile) as Array<{ id: string }>;
  const answers = contentKind === 'quote'
    ? (read('source/frase.json') as Array<{ character: string }>).map(({ character }) => character)
    : (read('content.json') as Array<{ kind: string; entityId?: string }>)
        .filter((content) => content.kind === contentKind).map((content) => content.entityId);
  const withContent = new Set(answers);
  return entities.filter((entity) => !withContent.has(entity.id) && !exclude.includes(entity.id)).slice(0, count).map((entity) => entity.id);
}

/** Con una combinación de filtros que no alcanza el pool mínimo, el marco muestra el aviso y no monta el juego. */
async function showsPoolWarning(page: Page): Promise<string[]> {
  const state = await page.evaluate(() => ({
    game: document.querySelector('[data-game-ready]') !== null,
    warning: document.body.innerText.includes('hacen falta al menos'),
  }));
  const problems: string[] = [];
  if (state.game) problems.push('se montó el juego aunque la combinación no alcanza el pool mínimo');
  if (!state.warning) problems.push('no aparece el aviso de que no alcanza el pool mínimo');
  return problems;
}

/**
 * Mayor o Menor: las dos opciones se apilan en un teléfono vertical y van lado a lado en horizontal
 * y desde `md` (768 px). Se comprueba también con una opción ya elegida, que es más alta.
 */
async function optionsLayout(page: Page): Promise<string[]> {
  const info = await page.evaluate(() => {
    const [a, b] = [...document.querySelectorAll<HTMLElement>('[data-option]')];
    return a && b ? { aTop: a.offsetTop, bTop: b.offsetTop, aBottom: a.offsetTop + a.offsetHeight, width: window.innerWidth, height: window.innerHeight } : null;
  });
  if (!info) return ['no se encontraron las dos opciones'];
  const wide = info.width >= 768 || info.width > info.height;
  const sameRow = Math.abs(info.aTop - info.bTop) < 2;
  const stacked = info.bTop >= info.aBottom - 1;
  if (wide && !sameRow) return [`las opciones deberían ir lado a lado en ${info.width}×${info.height}`];
  if (!wide && !stacked) return [`las opciones deberían apilarse en ${info.width}×${info.height}`];
  return [];
}

/** Elige una de las dos opciones y espera a que se muestren los valores. */
function afterPicking(index: number): (page: Page) => Promise<string[]> {
  return async (page) => {
    await page.locator('[data-option]').nth(index).click();
    await page.waitForSelector('[data-revealed="true"]');
    return optionsLayout(page);
  };
}

/**
 * Mayor o Menor del diseño de app, tras elegir: si fue un acierto, "Siguiente" es el botón grande de la barra inferior y no
 * una pastilla en el medio de las dos tarjetas (que tapaba el nombre de la segunda). Sin barra, sigue en el tablero.
 */
async function nextAction(page: Page): Promise<string[]> {
  const info = await page.evaluate(() => {
    const picked = document.querySelector('[data-option][data-picked="true"]');
    const dock = document.querySelector('#game-dock');
    return {
      correct: picked?.getAttribute('data-winner') === 'true',
      dockHasBox: !!dock && dock.getClientRects().length > 0,
      dockText: dock?.querySelector('button')?.textContent?.trim() ?? null,
      pill: document.querySelector('[data-part="next"]') !== null,
    };
  });
  if (!info.correct) return [];
  if (info.dockHasBox) {
    const problems: string[] = [];
    if (info.dockText !== 'Siguiente') problems.push(`tras un acierto, la barra inferior debería traer "Siguiente" y trae ${info.dockText === null ? 'nada' : `"${info.dockText}"`}`);
    if (info.pill) problems.push('"Siguiente" sigue en el medio de las tarjetas además de la barra inferior');
    return problems;
  }
  return info.pill ? [] : ['sin barra inferior, "Siguiente" debería estar en el tablero'];
}

/**
 * Estadísticas: la tarjeta del Pokémon detiene la ruleta también en el diseño de app, sin botón separado, y
 * en un teléfono alto el Pokémon y las seis estadísticas (2 × 3) entran sin scroll encima de la barra. Sin barra, el tablero
 * es el de siempre: la tarjeta es el botón que detiene la ruleta y las seis estadísticas van en una columna.
 */
async function statsLayout(page: Page): Promise<string[]> {
  const info = await page.evaluate(() => {
    const dock = document.querySelector('#game-dock');
    const dockBox = dock?.getBoundingClientRect();
    const slots = [...document.querySelectorAll<HTMLElement>('[role="group"][aria-label="Asignar estadística"] > button')].filter((slot) => slot.getClientRects().length > 0);
    const lastBottom = Math.max(0, ...slots.map((slot) => slot.getBoundingClientRect().bottom));
    return {
      phone: !!dock && dock.getClientRects().length > 0,
      dockText: dock?.querySelector('button')?.textContent?.trim() ?? null,
      dockTop: dockBox?.top ?? 0,
      slotCount: slots.length,
      twoColumns: slots.length >= 2 && Math.abs(slots[0].getBoundingClientRect().top - slots[1].getBoundingClientRect().top) < 2,
      lastBottom,
      tall: window.innerHeight >= 800,
      spinnerIsButton: document.querySelector('button[aria-label="Tocá para detener"]') !== null,
    };
  });
  const problems: string[] = [];
  if (info.slotCount !== 6) problems.push(`se esperaban 6 estadísticas y hay ${info.slotCount}`);
  if (info.phone) {
    if (info.dockText !== null) problems.push('Detener debe estar en la tarjeta, sin botón duplicado en la barra inferior');
    if (!info.spinnerIsButton) problems.push('la tarjeta del Pokémon debe detener la ruleta también en app');
    if (!info.twoColumns) problems.push('las estadísticas deberían ir de a dos (2 × 3) en el teléfono');
    if (info.tall && info.lastBottom > info.dockTop + 0.5) problems.push(`las seis estadísticas no entran encima de la barra inferior: terminan en ${Math.round(info.lastBottom)} y la barra empieza en ${Math.round(info.dockTop)}`);
  } else if (!info.spinnerIsButton) {
    problems.push('sin barra inferior, la tarjeta del Pokémon debería ser el botón que detiene la ruleta');
  }
  return problems;
}

/**
 * Los intentos del Clásico del diseño de app: por debajo de `lg` son tarjetas (retrato, nombre y las casillas en 4 columnas,
 * sin deslizar de costado) y la tabla no se ve; desde `lg` es la tabla de siempre y las tarjetas no se ven.
 */
async function attemptCards(page: Page): Promise<string[]> {
  const info = await page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>('[data-attempt-card]')];
    const visible = cards.filter((card) => card.getClientRects().length > 0);
    const table = document.querySelector('table');
    return {
      cards: cards.length,
      visible: visible.length,
      tableVisible: !!table && table.getClientRects().length > 0,
      overflowing: visible.filter((card) => card.scrollWidth > card.clientWidth + 1 || card.getBoundingClientRect().right > window.innerWidth + 1).length,
      help: [...document.querySelectorAll('button[aria-label="Qué significa cada columna"]')].some((button) => button.getClientRects().length > 0),
    };
  });
  const problems: string[] = [];
  if (info.visible > 0) {
    if (info.tableVisible) problems.push('se ven las tarjetas y también la tabla de intentos');
    if (info.overflowing > 0) problems.push(`${info.overflowing} tarjeta(s) se salen del ancho de la pantalla`);
    if (!info.help) problems.push('falta el "?" que explica las columnas');
  } else if (!info.tableVisible && info.cards > 0) {
    problems.push('no se ve ni la tabla ni las tarjetas de intentos');
  }
  return problems;
}

/**
 * La hoja de resultado del teléfono: con la partida ya terminada, la barra de abajo trae "Ver resultado" y abre una hoja con
 * Compartir, "Siguiente: …" y Modo infinito en ese orden (sin el bloque "Seguí jugando" en la página). Desde `lg`, el
 * resumen de siempre en la página.
 */
async function resultSheet(page: Page): Promise<string[]> {
  const phone = await page.evaluate(() => {
    const dock = document.querySelector('#game-dock');
    return !!dock && dock.getClientRects().length > 0;
  });
  if (!phone) {
    const inline = await page.evaluate(() => [...document.querySelectorAll('section')].some((section) => /Modo infinito/.test(section.textContent ?? '') && section.getClientRects().length > 0));
    return inline ? [] : ['sin barra inferior, el resumen debería estar en la página'];
  }
  const problems: string[] = [];
  const dockButton = page.locator('#game-dock button');
  if ((await dockButton.count()) === 0 || !/Ver resultado/.test((await dockButton.first().textContent()) ?? '')) return ['con la partida terminada, la barra inferior debería traer "Ver resultado"'];
  if (await page.evaluate(() => [...document.querySelectorAll('section')].some((section) => /Seguí jugando/.test(section.textContent ?? '') && section.getClientRects().length > 0 && !section.closest('dialog')))) {
    problems.push('el bloque "Seguí jugando" sigue en la página del teléfono');
  }
  await dockButton.first().click();
  await page.waitForSelector('dialog[data-sheet][open]');
  // La hoja sube desde abajo (0,22 s): se mide ya en su lugar.
  await page.waitForTimeout(450);
  const sheet = await page.evaluate(() => {
    const dialog = document.querySelector('dialog[data-sheet][open]')!;
    const box = dialog.getBoundingClientRect();
    return {
      fits: box.top >= -0.5 && box.bottom <= window.innerHeight + 0.5,
      actions: [...dialog.querySelectorAll('a, button')].map((element) => (element.textContent ?? '').trim()).filter((text) => text !== ''),
    };
  });
  if (!sheet.fits) problems.push('la hoja de resultado no entra entera en la pantalla');
  const order = ['Compartir resultado', 'Siguiente', 'Jugar en modo infinito'].map((label) => sheet.actions.findIndex((text) => text.includes(label)));
  if (order.some((index) => index === -1) || order[0] > order[1] || order[1] > order[2]) problems.push(`las acciones de la hoja no están en el orden Compartir, Siguiente, Modo infinito: ${sheet.actions.join(' | ')}`);
  await page.keyboard.press('Escape');
  return problems;
}

/**
 * El hub de la franquicia del diseño de app: por debajo de `lg` es una lista (el Clásico destacado con "Jugar" y una fila por
 * modo con su estado de hoy) y la grilla de tarjetas no se ve; desde `lg` es la grilla de siempre.
 */
async function hubList(page: Page): Promise<string[]> {
  const info = await page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('ul[class*="rows"] > li')];
    const visible = rows.filter((row) => row.getClientRects().length > 0);
    const grid = [...document.querySelectorAll('ul')].find((list) => /grid/.test(list.className));
    return {
      rows: rows.length,
      visible: visible.length,
      gridVisible: !!grid && grid.getClientRects().length > 0,
      lastBottom: Math.max(0, ...visible.map((row) => row.getBoundingClientRect().bottom)),
      states: visible.filter((row) => /Pendiente|Completado|Fallido/.test(row.textContent ?? '')).length,
      play: visible[0]?.textContent?.includes('Jugar') ?? false,
      tall: window.innerHeight >= 800,
      height: window.innerHeight,
    };
  });
  const problems: string[] = [];
  if (info.visible > 0) {
    if (info.gridVisible) problems.push('se ve la lista y también la grilla de tarjetas del hub');
    if (info.states !== info.visible) problems.push(`${info.visible - info.states} fila(s) del hub sin su estado de hoy`);
    if (!info.play) problems.push('el modo destacado del hub no trae "Jugar"');
    // "Todos los modos sin scroll" vale para los hubs de hasta 6 modos (Pokémon); Dragon Ball tiene 8 y Naruto 9.
    if (info.tall && info.rows <= 6 && info.lastBottom > info.height + 0.5) problems.push(`las filas del hub no entran sin scroll: terminan en ${Math.round(info.lastBottom)} de ${info.height}`);
  } else if (!info.gridVisible) {
    problems.push('no se ve ni la lista ni la grilla del hub');
  }
  return problems;
}

// --- Sesión 09: Dragon Ball --------------------------------------------------------------------

/** Seis personajes de Dragon Ball para probar la tabla llena del Clásico. */
const DB_SIX_ATTEMPTS = ['goku', 'vegeta', 'freezer', 'celula', 'gogeta', 'majin-buu'];

/**
 * Tres fallos seguros para sembrar una partida a medias de un modo de imagen con todas las series: de los
 * candidatos, los que no son la respuesta de hoy (con datos nuevos o al cambiar el día, cualquiera podría
 * serlo). La respuesta se calcula como en el juego: `pickDaily` sobre las entidades con imagen.
 */
function threeMisses(
  franchise: string,
  mode: string,
  file: string,
  candidates: readonly string[],
  require?: { key: string; equals: unknown },
): string[] {
  type Row = { id: string; image?: string; attrs: Record<string, unknown> };
  const pool = (JSON.parse(readFileSync(path.join(ROOT, 'data', franchise, file), 'utf8')) as Row[]).filter(
    (entity) => entity.image !== undefined && (require === undefined || entity.attrs[require.key] === require.equals),
  );
  const answer = pickDaily(pool, { franchise, mode, filterKey: 'all', day: getDay(new Date()) }).id;
  return candidates.filter((id) => id !== answer).slice(0, 3);
}

const DB_MISS_CANDIDATES = ['oolong', 'puar', 'yajirobe', 'krilin'];
/** Silueta solo usa las imágenes con fondo transparente (ver su config). */
const DB_SILHOUETTE = { key: 'imagenTransparente', equals: 1 };

/** Todas las series menos GT: la tabla del Clásico oculta lo que es de esa serie. */
const WITHOUT_GT = 'db.dbz.super.daima';

/** El juego de la línea de tiempo está montado (el modo queda oculto mientras no haya sucesos verificados). */
const TIMELINE_GAME = '[data-game-ready][data-over]';

async function hasTimelineGame(page: Page): Promise<boolean> {
  return (await page.locator(TIMELINE_GAME).count()) > 0;
}

/** Los sucesos de la línea de tiempo, de arriba abajo. */
function timelineTexts(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-item] p')].map((text) => (text.textContent ?? '').replace(/^\s*\d+/, '').trim()),
  );
}

/** Con una pantalla de teléfono: todo lo que se toca mide al menos 44 × 44 px, el asa también; nada se sale de la pantalla. */
async function timelineLayout(page: Page, { phone }: { phone: boolean }): Promise<string[]> {
  if (!(await hasTimelineGame(page))) return [];
  const info = await page.evaluate(() => {
    const boxOf = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { width: box.width, height: box.height, left: box.left, right: box.right };
    };
    return {
      items: [...document.querySelectorAll('[data-item]')].map(boxOf),
      handles: [...document.querySelectorAll('[data-handle]')].map(boxOf),
      width: window.innerWidth,
    };
  });
  const problems: string[] = [];
  if (info.items.length < 2) problems.push('no se encontraron los sucesos');
  if (info.items.some((box) => box.left < -0.5 || box.right > info.width + 0.5)) problems.push('un suceso se sale de la pantalla en horizontal');
  if (phone && info.handles.some((box) => box.width < TOUCH_TARGET_PX - 0.5 || box.height < TOUCH_TARGET_PX - 0.5)) {
    problems.push('el asa de arrastre mide menos de 44 × 44 px');
  }
  return problems;
}

/**
 * Arrastra el primer suceso hasta el tercer lugar, con el dedo (eventos táctiles reales) o con el mouse, y comprueba el orden.
 * Hasta el tercero y no solo hasta el segundo: al reordenar durante el arrastre el navegador podía correr la página bajo el
 * dedo (scroll anchoring) y el suceso se quedaba en el segundo lugar.
 */
async function timelineDrag(page: Page, { phone }: { phone: boolean }): Promise<string[]> {
  if (!(await hasTimelineGame(page))) return [];
  // La lista queda debajo de la navegación y los filtros: se lleva a la vista, como haría una persona antes de arrastrar.
  // Con el diseño de app hay una barra fija arriba: se deja la lista justo debajo de ella (si no, el dedo caería sobre la barra).
  await page.evaluate(() => {
    document.querySelector('[data-item]')?.scrollIntoView({ block: 'start' });
    const bar = document.querySelector('[class*="appBar"]');
    if (bar && getComputedStyle(bar).position === 'fixed') window.scrollBy(0, -(bar.getBoundingClientRect().bottom + 8));
  });
  const before = await timelineTexts(page);
  const boxes = await page.evaluate(() => {
    const items = [...document.querySelectorAll('[data-item]')].map((item) => item.getBoundingClientRect());
    const handle = document.querySelector('[data-item] [data-handle]')?.getBoundingClientRect();
    return handle && items.length > 2
      ? { handle: { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, third: { y: items[2].y, height: items[2].height } }
      : null;
  });
  if (!boxes) return ['no se encontró el asa de arrastre'];
  const scrollBefore = await page.evaluate(() => window.scrollY);
  const from = boxes.handle;
  const to = { x: from.x, y: boxes.third.y + boxes.third.height - 2 };
  const steps = 10;

  if (phone) {
    const client = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: from.x, y }] });
    await send('touchStart', from.y);
    for (let step = 1; step <= steps; step++) await send('touchMove', from.y + ((to.y - from.y) * step) / steps);
    await send('touchEnd', to.y);
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps });
    await page.mouse.up();
  }

  const after = await timelineTexts(page);
  const problems: string[] = [];
  if (after[0] !== before[1] || after[1] !== before[2] || after[2] !== before[0] || after.slice(3).join() !== before.slice(3).join()) {
    problems.push(`arrastrar el primer suceso hasta el tercer lugar no lo dejó tercero (${phone ? 'con el dedo' : 'con el mouse'})`);
  }
  if (phone && (await page.evaluate(() => window.scrollY)) !== scrollBefore) problems.push('la página se desplazó mientras se arrastraba con el dedo');
  return problems;
}

/** Con el teclado: enfocar "Bajar" del primer suceso, activarlo, y que el suceso baje y el foco lo acompañe. */
async function timelineKeyboard(page: Page): Promise<string[]> {
  if (!(await hasTimelineGame(page))) return [];
  const before = await timelineTexts(page);
  const down = page.locator('[data-item]').first().getByRole('button', { name: /^Bajar:/ });
  await down.focus();
  await page.keyboard.press('Enter');
  const after = await timelineTexts(page);
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
  const problems: string[] = [];
  if (after[1] !== before[0] || after[0] !== before[1]) problems.push('el botón "Bajar" no movió el suceso');
  if (!focused.includes(before[0])) problems.push('el foco no acompañó al suceso que se movió con el botón');
  return problems;
}

/** Mueve un suceso con el teclado, confirma el orden y comprueba que se cuenta un intento. */
async function timelineConfirm(page: Page, { phone }: { phone: boolean }): Promise<string[]> {
  if (!(await hasTimelineGame(page))) return [];
  const problems = await timelineKeyboard(page);
  await page.getByRole('button', { name: 'Confirmar orden' }).click();
  const counter = await page.locator('[data-game-ready] p', { hasText: /^Intento \d de \d$/ }).innerText();
  if (counter !== 'Intento 2 de 3') problems.push(`después de confirmar se esperaba "Intento 2 de 3" (Fácil) y dice "${counter}"`);
  return [...problems, ...(await timelineLayout(page, { phone }))];
}

/** Gasta los 3 intentos de la dificultad Fácil (o resuelve por suerte): el juego termina, muestra el orden correcto y el resumen del marco. */
async function timelineFinish(page: Page, { phone }: { phone: boolean }): Promise<string[]> {
  if (!(await hasTimelineGame(page))) return [];
  for (let attempt = 0; attempt < 3; attempt++) {
    if ((await page.locator(TIMELINE_GAME).getAttribute('data-over')) === 'true') break;
    // Un cambio cualquiera para poder confirmar de nuevo: el primer botón de mover que se pueda usar.
    // Solo las flechas (con nombre accesible): los nombres con retrato también son botones y no mueven nada.
    const move = page.locator('[data-item] button[aria-label]:not([aria-label^="Ayuda"]):not([disabled])').first();
    if ((await move.count()) > 0) await move.click();
    await page.getByRole('button', { name: 'Confirmar orden' }).click();
  }
  const problems: string[] = [];
  if ((await page.locator(TIMELINE_GAME).getAttribute('data-over')) !== 'true') problems.push('después de 3 intentos el juego no terminó');
  if ((await page.locator('[data-game-ready] [data-handle], [data-game-ready] button[aria-label]:not([aria-label^="Ayuda"])').count()) > 0) {
    problems.push('al terminar siguen los controles para mover los sucesos');
  }
  if ((await page.locator('section[data-won]').count()) === 0) problems.push('no aparece el resumen del marco al terminar');
  return [...problems, ...(await timelineLayout(page, { phone }))];
}

// --- Sesión 11: Naruto -------------------------------------------------------------------------

/** Seis personajes de Naruto para probar la tabla llena del Clásico. */
const NARUTO_SIX_ATTEMPTS = ['naruto-uzumaki', 'sasuke-uchiha', 'sakura-haruno', 'kakashi-hatake', 'itachi-uchiha', 'hinata-hyuga'];

/** Sin la serie original: los personajes que debutaron en ella ven su arco de debut oculto ("—"). */
const WITHOUT_NARUTO = 'shippuden.boruto';

/** El tablero de Conexiones está montado (si el modo no alcanza el pool, el marco muestra un aviso y no hay tablero). */
const CONNECTIONS_GAME = '[data-game-ready][data-over]';

async function hasConnectionsGame(page: Page): Promise<boolean> {
  return (await page.locator(CONNECTIONS_GAME).count()) > 0;
}

/** Las casillas de los modos de grupos (y las zonas de Venn): miden 44 px o más, no se salen y no cortan su texto. Solo dentro del juego: los Pokémon del fondo también usan `data-zone`. */
async function groupTilesLayout(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-game="shell"] :is([data-tile], button[data-zone])')];
    if (tiles.length === 0) return ['no hay casillas'];
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
    return tiles.flatMap((tile) => {
      const box = tile.getBoundingClientRect();
      const name = tile.getAttribute('aria-label') ?? tile.querySelector('img')?.alt ?? tile.textContent ?? '';
      return [
        ...(Math.min(box.width, box.height) < 44 * rem - 0.5 ? [`${name}: mide ${Math.round(box.width)} × ${Math.round(box.height)} px`] : []),
        ...(box.left < -0.5 || box.right > window.innerWidth + 0.5 ? [`${name}: se sale de la pantalla`] : []),
        ...(tile.scrollWidth > tile.clientWidth + 1 || tile.scrollHeight > tile.clientHeight + 1 ? [`${name}: texto cortado`] : []),
      ];
    });
  });
}

/**
 * La grilla de Conexiones: las casillas están en 4 columnas, caben en la pantalla, no cortan el texto, la
 * letra mide 11 px o más y ninguna palabra es más ancha que su casilla (si lo fuera, el nombre se partiría a
 * la mitad de una palabra).
 */
async function connectionsLayout(page: Page): Promise<string[]> {
  if (!(await hasConnectionsGame(page))) return [];
  const info = await page.evaluate(() => {
    const tiles = [...document.querySelectorAll<HTMLElement>('[data-tile]')];
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
    document.body.append(probe);
    const split: string[] = [];
    for (const tile of tiles) {
      const style = getComputedStyle(tile);
      probe.style.fontFamily = style.fontFamily;
      probe.style.fontSize = style.fontSize;
      probe.style.fontWeight = style.fontWeight;
      probe.style.letterSpacing = style.letterSpacing;
      const inner = tile.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      for (const word of (tile.firstChild?.textContent ?? '').split(/\s+/)) {
        probe.textContent = word;
        const width = probe.getBoundingClientRect().width;
        if (width > inner + 0.5) split.push(`${word} (${Math.round(width)} > ${Math.round(inner)} px)`);
      }
    }
    probe.remove();
    const boxes = tiles.map((tile) => tile.getBoundingClientRect());
    return {
      count: tiles.length,
      columns: new Set(boxes.map((box) => Math.round(box.left))).size,
      outside: boxes.filter((box) => box.left < -0.5 || box.right > window.innerWidth + 0.5).length,
      clipped: tiles
        .filter((tile) => tile.scrollWidth > tile.clientWidth + 1 || tile.scrollHeight > tile.clientHeight + 1)
        .map((tile) => tile.textContent ?? ''),
      smallest: Math.min(...tiles.map((tile) => parseFloat(getComputedStyle(tile).fontSize))),
      split,
    };
  });
  const problems: string[] = [];
  if (info.count % 4 !== 0 || info.count === 0) problems.push(`la cantidad de casillas debería ser múltiplo de 4 y hay ${info.count}`);
  if (info.columns !== 4) problems.push(`la grilla debería tener 4 columnas y tiene ${info.columns}`);
  if (info.outside > 0) problems.push(`${info.outside} casilla(s) se salen de la pantalla en horizontal`);
  if (info.clipped.length > 0) problems.push(`texto cortado en: ${info.clipped.join(', ')}`);
  if (info.smallest < 11 - 0.01) problems.push(`la letra de las casillas mide ${info.smallest} px (mínimo 11 px)`);
  if (info.split.length > 0) problems.push(`palabras que no entran enteras en su casilla: ${info.split.join(', ')}`);
  return problems;
}

/** Con el teclado: enfocar una casilla y elegirla con la barra espaciadora, y que el foco no se pierda. */
async function connectionsKeyboard(page: Page): Promise<string[]> {
  const tile = page.locator('[data-tile][aria-pressed="false"]').last();
  await tile.focus();
  await page.keyboard.press('Space');
  const state = await page.evaluate(() => ({
    pressed: document.activeElement?.getAttribute('aria-pressed'),
    isTile: document.activeElement?.hasAttribute('data-tile'),
  }));
  const problems: string[] = [];
  if (!state.isTile) problems.push('el foco no quedó en la casilla después de elegirla con el teclado');
  if (state.pressed !== 'true') problems.push('la barra espaciadora no eligió la casilla');
  // El foco sigue en la misma casilla: una segunda barra espaciadora la deselecciona.
  await page.keyboard.press('Space');
  return problems;
}

/** Elige 5 casillas (la quinta no se suma), deselecciona, elige 4 y las envía: se resuelve un grupo o cuesta un error. */
async function connectionsSelect(page: Page): Promise<string[]> {
  if (!(await hasConnectionsGame(page))) return [];
  const problems = await connectionsKeyboard(page);
  const tiles = page.locator('[data-tile]');
  const pressed = () => page.locator('[data-tile][aria-pressed="true"]').count();
  for (let index = 0; index < 5; index++) await tiles.nth(index).click();
  if ((await pressed()) !== 4) problems.push(`con 5 toques debería haber 4 elegidas y hay ${await pressed()}`);
  await page.getByRole('button', { name: /^Deseleccionar/ }).click();
  if ((await pressed()) !== 0) problems.push('"Deseleccionar todo" no deseleccionó');
  const submit = page.getByRole('button', { name: 'Enviar' });
  if (await submit.isEnabled()) problems.push('"Enviar" está habilitado sin 4 elegidas');
  for (let index = 0; index < 4; index++) await tiles.nth(index).click();
  if (!(await submit.isEnabled())) problems.push('"Enviar" sigue deshabilitado con 4 elegidas');
  await submit.click();
  const after = await page.evaluate(() => ({
    bands: document.querySelectorAll('[data-band]').length,
    text: document.body.innerText,
  }));
  const resolved = after.bands === 1;
  const failed = after.text.includes('Errores que podés cometer: 3 de 4');
  if (!resolved && !failed) problems.push('enviar 4 casillas no resolvió un grupo ni costó un error');
  return [...problems, ...(await connectionsLayout(page))];
}

/** Envía combinaciones hasta que el juego termina (se gastan los 4 errores o se resuelve) y comprueba el final. */
async function connectionsFinish(page: Page): Promise<string[]> {
  if (!(await hasConnectionsGame(page))) return [];
  const over = async () => (await page.locator(CONNECTIONS_GAME).getAttribute('data-over')) === 'true';
  for (let turn = 0; turn < 60 && !(await over()); turn++) {
    const clear = page.getByRole('button', { name: /^Deseleccionar/ });
    if (await clear.isEnabled()) await clear.click();
    const tiles = page.locator('[data-tile]');
    const total = await tiles.count();
    for (let offset = 0; offset < 4; offset++) await tiles.nth((turn + offset * 3) % total).click();
    // Una combinación repetida no cuenta: se avisa y se sigue con la próxima vuelta.
    await page.getByRole('button', { name: 'Enviar' }).click();
  }
  const problems: string[] = [];
  if (!(await over())) problems.push('después de 60 envíos el juego no terminó');
  const end = await page.evaluate(() => ({
    bands: document.querySelectorAll('[data-band]').length,
    tiles: document.querySelectorAll('[data-tile]').length,
    submit: [...document.querySelectorAll('button')].some((button) => button.textContent === 'Enviar'),
    summary: document.querySelector('section[data-won]') !== null,
  }));
  if (end.bands !== 4) problems.push(`al terminar deberían verse los 4 grupos con su nombre y hay ${end.bands}`);
  if (end.tiles > 0 || end.submit) problems.push('al terminar siguen la grilla o el botón de enviar');
  if (!end.summary) problems.push('no aparece el resumen del marco al terminar');
  return problems;
}

/** Quiz: contesta la pregunta y comprueba lo que tiene que aparecer (la elegida y la correcta marcadas, y el dato). */
async function quizAnswered(page: Page): Promise<string[]> {
  const tiles = page.locator('[data-part="quiz-card"] [data-tile]');
  if ((await tiles.count()) === 0) return [];
  const problems: string[] = [];
  const before = await tiles.count();
  await tiles.first().click();
  const after = await page.evaluate(() => ({
    marked: [...document.querySelectorAll('[data-part="quiz-card"] [data-tile]')].filter((tile) => tile.getAttribute('data-state') !== 'idle').length,
    fact: document.querySelector('[data-part="quiz-fact"]') !== null,
    summary: document.querySelector('section[data-won]') !== null,
  }));
  // Con un solo intento terminó: la elegida y la correcta (que pueden ser la misma) quedan marcadas.
  if (after.marked === 0) problems.push('al contestar no se marca ninguna opción');
  if (!after.fact) problems.push('al contestar no aparece el dato de la respuesta');
  if (!after.summary) problems.push('no aparece el resumen del marco al terminar');
  if ((await tiles.count()) !== before) problems.push('al contestar cambió la cantidad de opciones');
  return problems;
}

// --- Sesión 13: Yu-Gi-Oh -----------------------------------------------------------------------

/** Seis duelistas (uno de cada época) para probar la tabla llena del Clásico Duelista. */
const YUGIOH_SIX_DUELISTS = ['yugi-muto', 'seto-kaiba', 'jaden-yuki', 'chazz-princeton', 'yusei-fudo', 'jack-atlas'];

/** Seis cartas para probar la tabla de 8 columnas del Clásico Carta (con clases, atributos y dueños distintos). */
const YUGIOH_SIX_CARDS = ['dark-magician', 'blue-eyes-white-dragon', 'red-eyes-black-dragon', 'stardust-dragon', 'elemental-hero-sparkman', 'cyber-dragon'];

/** Sin GX: las cartas de Chazz y de los demás duelistas de GX no aparecen, y sus dueños se ocultan en la tabla. */
const WITHOUT_GX = 'dm.5ds';

/**
 * Los primeros `count` ids de un archivo de entidades, para sembrar fallos en un modo donde cualquiera puede ser la
 * respuesta (todos los duelistas tienen deck y carta as; todas las cartas, ilustración). Con 628 cartas casi seguro que
 * ninguno es la respuesta de hoy; con 45 duelistas, no tanto (3 de 45), así que esas rutas no llevan comprobación propia:
 * si la partida se ganara, solo cambiaría la captura.
 */
function someIds(franchise: string, entitiesFile: string, count: number): string[] {
  const entities = JSON.parse(readFileSync(path.join(ROOT, 'data', franchise, entitiesFile), 'utf8')) as Array<{ id: string }>;
  return entities.slice(0, count).map((entity) => entity.id);
}

// --- Sesión 14: teclado y páginas del sitio -----------------------------------------------------

/** Qué se busca con Tab: el campo de texto, el botón que abre la Pokédex, una opción de Mayor o Menor o el botón "Siguiente". */
type TabTarget = 'combobox' | 'picker' | 'option' | 'next';

/** Se llega al elemento buscado solo con Tab (hasta `limit` tabulaciones desde el principio de la página). */
async function tabTo(page: Page, target: TabTarget, limit = 80): Promise<boolean> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  for (let press = 0; press < limit; press++) {
    await page.keyboard.press('Tab');
    const reached = await page.evaluate((wanted: TabTarget) => {
      const element = document.activeElement;
      if (element === null) return false;
      if (wanted === 'combobox') return element.getAttribute('role') === 'combobox';
      if (wanted === 'picker') return element.hasAttribute('data-picker-open');
      if (wanted === 'option') return element.hasAttribute('data-option');
      return (element.textContent ?? '').trim() === 'Siguiente';
    }, target);
    if (reached) return true;
  }
  return false;
}

/**
 * Se juega con el teclado y nada más: se llega al campo con Tab, se escribe, se baja a la segunda sugerencia con
 * la flecha y se elige con Enter. El intento tiene que contar (cambia lo que se ve) y el foco no se pierde.
 */
async function keyboardGuess(page: Page): Promise<string[]> {
  // En el teléfono el botón de la Pokédex vive en la barra inferior (fuera de la zona del juego): se busca en toda la página.
  if ((await page.locator('[data-picker-open]').count()) > 0) return keyboardPickerGuess(page);
  if ((await page.locator(`${GAME_READY} input[role="combobox"]`).count()) === 0) return ['no hay campo de texto para jugar'];
  const problems: string[] = [];
  if (!(await tabTo(page, 'combobox'))) return ['no se llegó al campo de texto solo con Tab'];
  const before = await page.locator(GAME_READY).innerText();
  await page.keyboard.type('a');
  try {
    await page.waitForSelector('[role="listbox"] [role="option"]', { timeout: 5_000 });
  } catch {
    return ['al escribir no aparecieron sugerencias'];
  }
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  if ((await page.locator(GAME_READY).innerText()) === before) problems.push('elegir una sugerencia con Enter no registró ningún intento');
  return problems;
}

/**
 * El selector de Pokémon con el teclado y nada más: se llega al botón con Tab, Enter abre la Pokédex, se escribe,
 * se comprueba el desplegable de filtros, se pasa a la grilla con Tab, se mueve con la flecha y se elige
 * con Enter. El intento tiene que contar.
 */
async function keyboardPickerGuess(page: Page): Promise<string[]> {
  const problems: string[] = [];
  if (!(await tabTo(page, 'picker'))) return ['no se llegó al botón de la Pokédex solo con Tab'];
  const before = await page.locator(GAME_READY).innerText();
  await page.keyboard.press('Enter');
  try {
    await page.waitForSelector('dialog[open] button[data-pokemon]', { timeout: 5_000 });
  } catch {
    return ['Enter en el botón no abrió la Pokédex'];
  }
  // En el teléfono (diseño de app) la Pokédex ocupa toda la pantalla y tiene otra disposición: chips y confirmación.
  const phone = await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    return dialog !== null && dialog.getBoundingClientRect().width >= window.innerWidth - 1;
  });
  if (phone) return keyboardPickerGuessPhone(page, before);
  // En un teléfono el campo no se enfoca solo (el teclado taparía la grilla): se llega con Tab desde el botón de cerrar.
  for (let press = 0; press < 3; press++) {
    if (await page.evaluate(() => document.activeElement?.tagName === 'INPUT')) break;
    await page.keyboard.press('Tab');
  }
  if (!(await page.evaluate(() => document.activeElement?.tagName === 'INPUT'))) return ['en la Pokédex no se llegó al buscador con Tab'];
  await page.keyboard.type('a');
  await page.waitForTimeout(150);
  await page.keyboard.press('Tab');
  const trigger = page.locator('dialog[open]').getByRole('button', { name: /^Filtros/ });
  if ((await trigger.count()) !== 1 || !(await trigger.evaluate((button) =>
    button === document.activeElement && button.hasAttribute('aria-expanded'),
  ))) return ['desde el buscador, el primer Tab no llegó al botón Filtros con nombre accesible y aria-expanded'];

  // Ambas teclas deben abrir el panel y Escape debe descartarlo antes que el diálogo.
  for (const key of ['Enter', 'Space']) {
    await page.keyboard.press(key);
    const opened = await page.waitForFunction(() => {
      const button = document.querySelector('dialog[open] button[aria-expanded="true"]');
      const id = button?.getAttribute('aria-controls');
      const panel = id ? document.getElementById(id) : null;
      return panel?.getAttribute('role') === 'region' && panel.getClientRects().length > 0;
    }, undefined, { timeout: 2_000 }).then(() => true).catch(() => false);
    if (!opened) return [`${key} en Filtros no abrió una región visible vinculada por aria-controls con aria-expanded="true"`];
    const focused = await page.waitForFunction(() => {
      const button = document.querySelector('dialog[open] button[aria-expanded="true"]');
      const id = button?.getAttribute('aria-controls');
      const firstChip = id ? document.getElementById(id)?.querySelector('button[aria-pressed]') : null;
      return firstChip !== null && firstChip !== undefined && document.activeElement === firstChip;
    }, undefined, { timeout: 2_000 }).then(() => true).catch(() => false);
    if (!focused) return [`al abrir Filtros con ${key}, el foco no entró al primer chip`];
    await page.keyboard.press('Escape');
    const closed = await page.waitForFunction(() => {
      const button = document.querySelector('dialog[open] button[aria-expanded="false"]');
      const id = button?.getAttribute('aria-controls');
      const panel = id ? document.getElementById(id) : null;
      return panel !== null && panel.getClientRects().length === 0;
    }, undefined, { timeout: 2_000 }).then(() => true).catch(() => false);
    if ((await page.locator('dialog[open]').count()) === 0) return ['Escape en Filtros cerró la Pokédex en lugar de cerrar solo el desplegable'];
    if (!closed) return ['Escape no ocultó el desplegable de Filtros ni restableció aria-expanded="false"'];
    if (!(await trigger.evaluate((button) => document.activeElement === button))) return ['Escape cerró Filtros pero no devolvió el foco a su botón'];
  }

  let onGrid = false;
  for (let press = 0; press < 2; press++) {
    await page.keyboard.press('Tab');
    onGrid = await page.evaluate(() => document.activeElement?.matches('dialog[open] button[data-pokemon]') ?? false);
    if (onGrid) break;
    const clear = page.getByRole('button', { name: 'Limpiar filtros', exact: true });
    if ((await clear.count()) !== 1 || !(await clear.evaluate((button) => document.activeElement === button))) {
      return ['entre Filtros y la grilla, Tab llegó a un elemento distinto de Limpiar filtros o una celda Pokémon'];
    }
  }
  if (!onGrid) return ['desde Filtros, no se llegó a una celda de la grilla en un máximo de dos Tab'];
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  if ((await page.locator('dialog[open]').count()) > 0) problems.push('elegir un Pokémon con Enter no cerró la Pokédex');
  if ((await page.locator(GAME_READY).innerText()) === before) problems.push('elegir un Pokémon con Enter no registró ningún intento');
  return problems;
}

/**
 * La Pokédex del teléfono con el teclado y nada más: desde la ✕ se llega con Tab a la lupa, Enter abre el buscador y lo
 * enfoca, se escribe, los chips Tipo y Generación abren su panel con Enter y Escape lo cierra sin cerrar la Pokédex,
 * se pasa a la grilla con Tab, Enter en una celda la marca y Enter en "Elegir a …" confirma. El intento tiene que contar.
 */
async function keyboardPickerGuessPhone(page: Page, before: string): Promise<string[]> {
  const tabUntil = async (matches: string, limit: number, key = 'Tab'): Promise<boolean> => {
    for (let press = 0; press < limit; press++) {
      await page.keyboard.press(key);
      if (await page.evaluate((selector) => document.activeElement?.matches(selector) ?? false, matches)) return true;
    }
    return false;
  };
  if (!(await tabUntil('dialog[open] button[aria-label^="Buscar por nombre"]', 4))) return ['en la Pokédex del teléfono no se llegó a la lupa con Tab'];
  await page.keyboard.press('Enter');
  const searching = await page.waitForFunction(() => document.activeElement?.tagName === 'INPUT', undefined, { timeout: 2_000 }).then(() => true).catch(() => false);
  if (!searching) return ['Enter en la lupa no abrió el buscador ni le dio el foco'];
  await page.keyboard.type('a');
  await page.waitForTimeout(150);
  // Los chips van antes del buscador en el orden del documento: se vuelve a ellos con Shift+Tab.
  if (!(await tabUntil('dialog[open] button[aria-expanded][aria-controls]', 3, 'Shift+Tab'))) return ['desde el buscador, Shift+Tab no llegó a un chip de filtros con aria-expanded'];
  await page.keyboard.press('Enter');
  const opened = await page.waitForFunction(() => {
    const chip = document.querySelector('dialog[open] button[aria-expanded="true"][aria-controls]');
    const panel = document.getElementById(chip?.getAttribute('aria-controls') ?? '');
    return panel !== null && panel.getClientRects().length > 0;
  }, undefined, { timeout: 2_000 }).then(() => true).catch(() => false);
  if (!opened) return ['Enter en un chip de filtros no abrió su panel'];
  await page.keyboard.press('Escape');
  if ((await page.locator('dialog[open]').count()) === 0) return ['Escape en los filtros cerró la Pokédex en lugar de cerrar solo el panel'];
  if (!(await page.evaluate(() => document.activeElement?.getAttribute('aria-expanded') === 'false' && document.querySelector('dialog[open] button[aria-expanded="true"][aria-controls]') === null))) {
    return ['Escape no cerró el panel de filtros o no devolvió el foco a su chip'];
  }
  if (!(await tabUntil('dialog[open] button[data-pokemon]', 6))) return ['desde los chips, Tab no llegó a una celda de la grilla en un máximo de seis pulsaciones'];
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const marked = await page.waitForFunction(() => document.querySelector('dialog[open] button[data-pokemon][aria-pressed="true"]') !== null, undefined, { timeout: 2_000 }).then(() => true).catch(() => false);
  if (!marked) return ['Enter en una celda no la marcó (aria-pressed)'];
  if ((await page.locator('dialog[open]').count()) === 0) return ['marcar un Pokémon cerró la Pokédex sin confirmar'];
  if (!(await tabUntil('dialog[open] button:not([data-pokemon])', 3)) || !(await page.evaluate(() => /^Elegir a /.test(document.activeElement?.textContent?.replace(/^\W+/, '') ?? '')))) {
    return ['después de marcar, Tab no llegó al botón "Elegir a …"'];
  }
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const problems: string[] = [];
  if ((await page.locator('dialog[open]').count()) > 0) problems.push('confirmar con Enter no cerró la Pokédex');
  if ((await page.locator(GAME_READY).innerText()) === before) problems.push('confirmar un Pokémon con Enter no registró ningún intento');
  return problems;
}

/** Mayor o Menor con el teclado: se llega a una opción con Tab, se elige con Enter, y si fue correcta se sigue con "Siguiente". */
async function keyboardPick(page: Page): Promise<string[]> {
  if (!(await tabTo(page, 'option'))) return ['no se llegó a una opción solo con Tab'];
  await page.keyboard.press('Enter');
  try {
    await page.waitForSelector('[data-revealed="true"]', { timeout: 5_000 });
  } catch {
    return ['elegir una opción con Enter no reveló los valores'];
  }
  const next = page.getByRole('button', { name: 'Siguiente' });
  if ((await next.count()) === 0) return [];
  const problems: string[] = [];
  if (!(await tabTo(page, 'next'))) return ['no se llegó a "Siguiente" solo con Tab'];
  const before = await page.locator('[data-option]').first().innerText();
  await page.keyboard.press('Enter');
  // La ronda nueva entra después del fundido de salida (200 ms, ver `LEAVE_MS` en HigherLowerBoard).
  const advanced = await page
    .waitForFunction((text) => (document.querySelector('[data-option]') as HTMLElement | null)?.innerText !== text, before, { timeout: 2_000 })
    .then(() => true)
    .catch(() => false);
  if (!advanced) problems.push('"Siguiente" con Enter no pasó a la ronda siguiente');
  return problems;
}

/** Los modos de Pokémon que usan el motor de pista de texto (sesión 06) y el tipo de contenido de cada uno. */
const TEXT_MODES = [
  { slug: 'descripcion', contentKind: 'dex' },
  { slug: 'movimiento-insignia', contentKind: 'signature-move' },
] as const;

/** Los modos de Pokémon que usan el motor de imagen (sesión 05). */
const IMAGE_MODES = [{ slug: 'silueta' }, { slug: 'carta' }] as const;

/** Fixture visual del sello. La validez del resultado del juego se verifica en CategoryBoardGame.test.ts. */
async function previewCategoryStamp(page: Page, outcome: 'won' | 'failed'): Promise<string[]> {
  const result = await page.locator('[data-part="category-grid"]').evaluate((grid, outcome) => {
    grid.setAttribute('data-outcome', outcome);
    const stamp = getComputedStyle(grid, '::after');
    const cell = grid.querySelector('[data-part="category-cell"]')!;
    return { image: stamp.backgroundImage, faded: Number(getComputedStyle(cell).opacity) < 0.5, passThrough: stamp.pointerEvents === 'none' };
  }, outcome);
  const problems: string[] = [];
  if (!result.image.includes(outcome === 'won' ? 'logrado.webp' : 'fallaste.webp')) problems.push('falta el sello WebP del resultado');
  if (!result.faded) problems.push('la grilla no se atenúa detrás del sello');
  if (!result.passThrough) problems.push('el sello puede interceptar clics');
  return problems;
}

const ROUTES: RouteCheck[] = [
  { name: 'dragon-ball-casillas', path: '/dragon-ball/casillas', ready: GAME_READY },
  { name: 'naruto-casillas', path: '/naruto/casillas', ready: GAME_READY },
  ...(['naruto', 'dragon-ball'] as const).flatMap((franchise): RouteCheck[] => (['won', 'failed'] as const).map((outcome) => ({
    name: `${franchise}-casillas-sello-${outcome}`,
    path: `/${franchise}/casillas`,
    ready: GAME_READY,
    check: (page) => previewCategoryStamp(page, outcome),
  }))),
  { name: 'inicio', path: '/' },
  // Las pestañas del teléfono (sesión 26): Retos, Estadísticas y Más.
  { name: 'retos', path: '/retos' },
  { name: 'estadisticas', path: '/estadisticas' },
  { name: 'mas', path: '/mas' },
  // Versus (sesión 30): las páginas solo existen con NEXT_PUBLIC_VERSUS_URL (corré el script con la variable puesta).
  ...(process.env.NEXT_PUBLIC_VERSUS_URL ? [{ name: 'versus', path: '/versus' }, { name: 'versus-crear', path: '/versus/crear' }, { name: 'versus-sala', path: '/versus/sala?c=K7P2QX' }] : []),
  { name: 'creditos', path: '/creditos' },
  {
    // Con las listas de páginas de origen abiertas: los enlaces de adentro también miden 44 px en teléfono.
    name: 'creditos-abierto',
    path: '/creditos',
    before: async (page) => {
      await page.locator('details').evaluateAll((all) => all.forEach((details) => details.setAttribute('open', '')));
      return [];
    },
  },
  { name: 'pokemon-hub', path: '/pokemon', check: hubList },
  { name: 'pokemon-clasico', path: '/pokemon/clasico', ready: GAME_READY },
  {
    // Todas las series: 8 columnas.
    name: 'pokemon-clasico-6-intentos',
    path: '/pokemon/clasico',
    ready: GAME_READY,
    storage: seededGame('all', SIX_ATTEMPTS),
    check: attemptCards,
  },
  {
    // Solo g1 y g2: aparece la columna condicional de Hábitat, 9 columnas.
    name: 'pokemon-clasico-g1g2-6-intentos',
    path: '/pokemon/clasico?s=g1.g2',
    ready: GAME_READY,
    storage: seededGame('g1.g2', SIX_ATTEMPTS),
  },
  {
    // Partida ganada (se jugaron las 72 de g6): resumen, compartir y una tabla larga.
    name: 'pokemon-clasico-victoria',
    path: '/pokemon/clasico?s=g6',
    ready: GAME_READY,
    storage: { ...seededGame('g6', wholeGeneration('g6')), ...seededStats() },
    check: resultSheet,
  },
  // El selector de Pokémon (la Pokédex): abierto con todos, y con el filtro de una sola generación.
  { name: 'pokemon-clasico-pokedex', path: '/pokemon/clasico', ready: GAME_READY, before: (page, context) => openPicker(page, context) },
  { name: 'pokemon-clasico-pokedex-g1', path: '/pokemon/clasico?s=g1', ready: GAME_READY, before: (page, context) => openPicker(page, context) },
  {
    name: 'pokemon-clasico-ayuda',
    path: '/pokemon/clasico',
    ready: GAME_READY,
    before: (page, context) => openDialog(page, 'Cómo se juega', context),
  },
  {
    name: 'pokemon-clasico-estadisticas',
    path: '/pokemon/clasico',
    ready: GAME_READY,
    storage: seededStats(),
    before: (page, context) => openDialog(page, 'Estadísticas', context),
  },
  {
    name: 'pokemon-clasico-estadisticas-vacias',
    path: '/pokemon/clasico',
    ready: GAME_READY,
    before: (page, context) => openDialog(page, 'Estadísticas', context),
  },
  ...IMAGE_MODES.flatMap(({ slug }) => [
    { name: `pokemon-${slug}`, path: `/pokemon/${slug}`, ready: GAME_READY, check: imageFitsWithField },
    {
      // A medio revelar: tres pasos más de la imagen.
      name: `pokemon-${slug}-3-fallos`,
      path: `/pokemon/${slug}`,
      ready: GAME_READY,
      storage: seededGame('all', THREE_MISSES, slug),
      check: imageFitsWithField,
    },
    {
      // Partida ganada (se jugaron las 72 de g6): la imagen entera y el resumen del marco.
      name: `pokemon-${slug}-victoria`,
      path: `/pokemon/${slug}?s=g6`,
      ready: GAME_READY,
      storage: seededGame('g6', wholeGeneration('g6'), slug),
    },
  ]),
  ...TEXT_MODES.flatMap(({ slug, contentKind }) => [
    { name: `pokemon-${slug}`, path: `/pokemon/${slug}`, ready: GAME_READY },
    {
      // Con 6 fallos ya se desbloquearon todas las pistas.
      name: `pokemon-${slug}-6-fallos`,
      path: `/pokemon/${slug}`,
      ready: GAME_READY,
      storage: seededGame('all', neverAnswers(contentKind, 6), slug),
    },
    {
      // Partida ganada (se jugaron las 72 de g6): todas las pistas abiertas y el resumen del marco.
      name: `pokemon-${slug}-victoria`,
      path: `/pokemon/${slug}?s=g6`,
      ready: GAME_READY,
      storage: seededGame('g6', wholeGeneration('g6'), slug),
    },
  ]),
  // Sesión 07: Moveset (lista de pistas) y Mayor o Menor (puntaje).
  { name: 'pokemon-moveset', path: '/pokemon/moveset', ready: GAME_READY },
  {
    // Con 3 fallos ya se ven las 4 pistas.
    name: 'pokemon-moveset-3-fallos',
    path: '/pokemon/moveset',
    ready: GAME_READY,
    storage: seededGame('all', neverAnswers('moveset', 3), 'moveset'),
  },
  {
    name: 'pokemon-moveset-victoria',
    path: '/pokemon/moveset?s=g6',
    ready: GAME_READY,
    storage: seededGame('g6', wholeGeneration('g6'), 'moveset'),
  },
  { name: 'pokemon-mayor-o-menor', path: '/pokemon/mayor-o-menor', ready: GAME_READY, check: optionsLayout },
  // Una de las dos opciones es la mayor: elegir una y la otra cubre el acierto y el error, sea cual sea el día.
  {
    name: 'pokemon-mayor-o-menor-elegida-1',
    path: '/pokemon/mayor-o-menor',
    ready: GAME_READY,
    check: async (page) => [...(await afterPicking(0)(page)), ...(await nextAction(page))],
  },
  {
    name: 'pokemon-mayor-o-menor-elegida-2',
    path: '/pokemon/mayor-o-menor',
    ready: GAME_READY,
    check: async (page) => [...(await afterPicking(1)(page)), ...(await nextAction(page))],
  },
  { name: 'pokemon-estadisticas', path: '/pokemon/estadisticas', ready: GAME_READY, check: statsLayout },
  // Modos de grupos (2026-12-15): Conexiones en 4 × 4 y 5 × 5 (imagen y nombre en cada casilla), Impostor y Venn.
  { name: 'pokemon-conexiones', path: '/pokemon/conexiones', ready: GAME_READY, check: groupTilesLayout },
  { name: 'pokemon-conexiones-5x5', path: '/pokemon/conexiones', ready: GAME_READY, storage: { 'md:v1:size:pokemon:conexiones': '5' }, check: groupTilesLayout },
  { name: 'pokemon-impostor', path: '/pokemon/impostor', ready: GAME_READY, check: groupTilesLayout },
  { name: 'pokemon-diagrama', path: '/pokemon/diagrama', ready: GAME_READY, check: groupTilesLayout },
  {
    name: 'pokemon-mayor-o-menor-estadisticas',
    path: '/pokemon/mayor-o-menor',
    ready: GAME_READY,
    storage: seededScoreStats(),
    before: (page, context) => openDialog(page, 'Estadísticas', context),
  },
  // Sesión 09: los 9 modos de Dragon Ball, todos jugables desde que se verificaron las frases y los sucesos
  // (2026-10-12). Un modo que se quede sin contenido verificado se oculta y su ruta muestra "Próximamente".
  { name: 'dragon-ball', path: '/dragon-ball', check: hubList },
  { name: 'dragon-ball-clasico', path: '/dragon-ball/clasico', ready: GAME_READY },
  {
    // 7 columnas, con la serie y la saga de debut con el nombre de cada una.
    name: 'dragon-ball-clasico-6-intentos',
    path: '/dragon-ball/clasico',
    ready: GAME_READY,
    storage: seededGame('all', DB_SIX_ATTEMPTS, 'clasico', 'dragon-ball'),
    check: attemptCards,
  },
  {
    // Sin GT: las transformaciones de GT desaparecen y Gogeta, que debutó en GT, ve su debut oculto ("—").
    name: 'dragon-ball-clasico-sin-gt',
    path: `/dragon-ball/clasico?s=${WITHOUT_GT}`,
    ready: GAME_READY,
    storage: seededGame(WITHOUT_GT, DB_SIX_ATTEMPTS, 'clasico', 'dragon-ball'),
  },
  ...['silueta'].flatMap((slug) => [
    { name: `dragon-ball-${slug}`, path: `/dragon-ball/${slug}`, ready: GAME_READY, check: imageFitsWithField },
    {
      name: `dragon-ball-${slug}-3-fallos`,
      path: `/dragon-ball/${slug}`,
      ready: GAME_READY,
      storage: seededGame(
        'all',
        threeMisses('dragon-ball', slug, 'entities.json', DB_MISS_CANDIDATES, slug === 'silueta' ? DB_SILHOUETTE : undefined),
        slug,
        'dragon-ball',
      ),
      check: imageFitsWithField,
    },
  ]),
  // Conexiones (2026-11-14): el mismo juego que el de Naruto, con los grupos de data/dragon-ball/source/conexiones.json.
  { name: 'dragon-ball-conexiones', path: '/dragon-ball/conexiones', ready: GAME_READY, check: connectionsLayout },
  { name: 'dragon-ball-conexiones-seleccion', path: '/dragon-ball/conexiones', ready: GAME_READY, check: connectionsSelect },
  { name: 'dragon-ball-conexiones-terminado', path: '/dragon-ball/conexiones', ready: GAME_READY, check: connectionsFinish },
  // Solo Dragon Ball Z: es la única serie que alcanza el pool mínimo sola.
  { name: 'dragon-ball-conexiones-solo-z', path: '/dragon-ball/conexiones?s=dbz', ready: GAME_READY, check: connectionsLayout },
  // Quiz (2026-11-15, en el lugar de Borroso): una pregunta con 12 opciones, sin contestar y contestada.
  { name: 'dragon-ball-quiz', path: '/dragon-ball/quiz', ready: GAME_READY },
  { name: 'dragon-ball-quiz-contestada', path: '/dragon-ball/quiz', ready: GAME_READY, check: quizAnswered },
  { name: 'dragon-ball-frase', path: '/dragon-ball/frase', ready: GAME_READY },
  {
    // Con 6 fallos ya se desbloquearon todas las pistas (raza y afiliación).
    name: 'dragon-ball-frase-6-fallos',
    path: '/dragon-ball/frase',
    ready: GAME_READY,
    storage: seededGame('all', neverAnswers('quote', 6, 'dragon-ball'), 'frase', 'dragon-ball'),
  },
  { name: 'dragon-ball-tecnica', path: '/dragon-ball/tecnica', ready: GAME_READY },
  { name: 'dragon-ball-linea-de-tiempo', path: '/dragon-ball/linea-de-tiempo', ready: GAME_READY, check: timelineLayout },
  // Arrastrar: con el dedo en un teléfono y con el mouse en el resto.
  { name: 'dragon-ball-linea-de-tiempo-arrastrar', path: '/dragon-ball/linea-de-tiempo', ready: GAME_READY, check: timelineDrag },
  { name: 'dragon-ball-linea-de-tiempo-confirmado', path: '/dragon-ball/linea-de-tiempo', ready: GAME_READY, check: timelineConfirm },
  { name: 'dragon-ball-linea-de-tiempo-terminado', path: '/dragon-ball/linea-de-tiempo', ready: GAME_READY, check: timelineFinish },
  // Sin escenario de pool insuficiente: desde que cada serie tiene al menos 15 sucesos, ninguna combinación se queda por debajo del mínimo.
  // Sesión 11: los 9 modos de Naruto. Silueta queda oculto hasta recortar el fondo de las imágenes (sesión 19): su
  // ruta se revisa igual (muestra "Próximamente"). Los demás son jugables con todas las series (Frase, desde que se
  // verificaron las frases el 2026-10-12).
  { name: 'naruto', path: '/naruto', check: hubList },
  { name: 'naruto-clasico', path: '/naruto/clasico', ready: GAME_READY },
  {
    // 7 columnas, con el arco de debut con su nombre corto.
    name: 'naruto-clasico-6-intentos',
    path: '/naruto/clasico',
    ready: GAME_READY,
    storage: seededGame('all', NARUTO_SIX_ATTEMPTS, 'clasico', 'naruto'),
    check: attemptCards,
  },
  {
    // Sin la serie original: quienes debutaron en ella ven su arco de debut oculto.
    name: 'naruto-clasico-sin-naruto',
    path: `/naruto/clasico?s=${WITHOUT_NARUTO}`,
    ready: GAME_READY,
    storage: seededGame(WITHOUT_NARUTO, NARUTO_SIX_ATTEMPTS, 'clasico', 'naruto'),
  },
  { name: 'naruto-borroso', path: '/naruto/borroso', ready: GAME_READY, check: imageFitsWithField },
  ...(['ojo', 'jutsu'] as const).flatMap((slug) => [
    { name: `naruto-${slug}`, path: `/naruto/${slug}`, ready: GAME_READY, check: imageFitsWithField },
    {
      // A medio revelar: tres personajes que no pueden ser la respuesta (no tienen contenido de ese tipo).
      name: `naruto-${slug}-3-fallos`,
      path: `/naruto/${slug}`,
      ready: GAME_READY,
      storage: seededGame('all', neverAnswers(slug === 'ojo' ? 'eye' : 'jutsu', 3, 'naruto', 'entities.json', ['konohamaru-sarutobi']), slug, 'naruto'),
      check: imageFitsWithField,
    },
  ]),
  // Ningún jutsu es de Boruto: con solo esa serie el modo no alcanza el pool mínimo.
  { name: 'naruto-jutsu-sin-pool', path: '/naruto/jutsu?s=boruto', check: showsPoolWarning },
  { name: 'naruto-equipo', path: '/naruto/equipo', ready: GAME_READY },
  {
    // Con 3 fallos ya se ven 4 miembros.
    name: 'naruto-equipo-3-fallos',
    path: '/naruto/equipo',
    ready: GAME_READY,
    storage: seededGame('all', neverAnswers('team', 3, 'naruto'), 'equipo', 'naruto'),
  },
  { name: 'naruto-emoji', path: '/naruto/emoji', ready: GAME_READY },
  {
    // Con 6 fallos ya se desbloquearon todas las pistas.
    name: 'naruto-emoji-6-fallos',
    path: '/naruto/emoji',
    ready: GAME_READY,
    storage: seededGame('all', neverAnswers('emoji', 6, 'naruto'), 'emoji', 'naruto'),
  },
  { name: 'naruto-frase', path: '/naruto/frase', ready: GAME_READY },
  {
    // Con 6 fallos ya se desbloquearon todas las pistas (a quién se la dijo y en qué arco).
    name: 'naruto-frase-6-fallos',
    path: '/naruto/frase',
    ready: GAME_READY,
    storage: seededGame('all', neverAnswers('quote', 6, 'naruto'), 'frase', 'naruto'),
  },
  { name: 'naruto-silueta', path: '/naruto/silueta' },
  { name: 'naruto-conexiones', path: '/naruto/conexiones', ready: GAME_READY, check: connectionsLayout },
  { name: 'naruto-conexiones-seleccion', path: '/naruto/conexiones', ready: GAME_READY, check: connectionsSelect },
  { name: 'naruto-conexiones-terminado', path: '/naruto/conexiones', ready: GAME_READY, check: connectionsFinish },
  // Solo la serie original: pocos grupos, pero alcanzan para un tablero.
  { name: 'naruto-conexiones-solo-naruto', path: '/naruto/conexiones?s=naruto', ready: GAME_READY, check: connectionsLayout },
  // Solo Boruto: desde los grupos de Boruto del 2026-10-23 hay tableros (pocos, se repiten).
  { name: 'naruto-conexiones-solo-boruto', path: '/naruto/conexiones?s=boruto', ready: GAME_READY, check: connectionsLayout },
  // Línea de tiempo (2026-10-26): el mismo juego que el de Dragon Ball, con sus cuatro revisiones.
  { name: 'naruto-linea-de-tiempo', path: '/naruto/linea-de-tiempo', ready: GAME_READY, check: timelineLayout },
  { name: 'naruto-linea-de-tiempo-arrastrar', path: '/naruto/linea-de-tiempo', ready: GAME_READY, check: timelineDrag },
  { name: 'naruto-linea-de-tiempo-confirmado', path: '/naruto/linea-de-tiempo', ready: GAME_READY, check: timelineConfirm },
  { name: 'naruto-linea-de-tiempo-terminado', path: '/naruto/linea-de-tiempo', ready: GAME_READY, check: timelineFinish },
  // Sesión 13: los 10 modos de Yu-Gi-Oh. Duelista, el principal, va primero; con una sola serie (14 a 16 duelistas)
  // también se puede jugar.
  { name: 'yugioh', path: '/yugioh' },
  { name: 'yugioh-duelista', path: '/yugioh/duelista', ready: GAME_READY },
  {
    // 6 columnas, con la serie de debut con el nombre de cada serie.
    name: 'yugioh-duelista-6-intentos',
    path: '/yugioh/duelista',
    ready: GAME_READY,
    storage: seededGame('all', YUGIOH_SIX_DUELISTS, 'duelista', 'yugioh'),
  },
  { name: 'yugioh-duelista-solo-5ds', path: '/yugioh/duelista?s=5ds', ready: GAME_READY },
  { name: 'yugioh-carta', path: '/yugioh/carta', ready: GAME_READY },
  {
    // 8 columnas: la tabla más ancha del sitio.
    name: 'yugioh-carta-6-intentos',
    path: '/yugioh/carta',
    ready: GAME_READY,
    storage: seededGame('all', YUGIOH_SIX_CARDS, 'carta', 'yugioh'),
  },
  {
    // Sin GX: los dueños de GX y su serie se ocultan en las celdas de Duelista y Serie.
    name: 'yugioh-carta-sin-gx',
    path: `/yugioh/carta?s=${WITHOUT_GX}`,
    ready: GAME_READY,
    storage: seededGame(WITHOUT_GX, YUGIOH_SIX_CARDS, 'carta', 'yugioh'),
  },
  // Silueta: el monstruo recortado del fondo, en negro; con fallos se va aclarando. Tres cartas sin silueta (magias o
  // trampas, o un recorte descartado) que nunca son la respuesta.
  { name: 'yugioh-silueta', path: '/yugioh/silueta', ready: GAME_READY, check: imageFitsWithField },
  {
    name: 'yugioh-silueta-3-fallos',
    path: '/yugioh/silueta',
    ready: GAME_READY,
    storage: seededGame('all', neverAnswers('silhouette', 3, 'yugioh', 'cards.json'), 'silueta', 'yugioh'),
    check: imageFitsWithField,
  },
  { name: 'yugioh-texto', path: '/yugioh/texto', ready: GAME_READY },
  {
    // Con 6 fallos ya se desbloquearon todas las pistas: seis cartas sin texto en español, que nunca son la respuesta.
    name: 'yugioh-texto-6-fallos',
    path: '/yugioh/texto',
    ready: GAME_READY,
    storage: seededGame('all', neverAnswers('card-text', 6, 'yugioh', 'cards.json'), 'texto', 'yugioh'),
  },
  ...(['arte', 'zoom'] as const).flatMap((slug) => [
    { name: `yugioh-${slug}`, path: `/yugioh/${slug}`, ready: GAME_READY, check: imageFitsWithField },
    {
      name: `yugioh-${slug}-3-fallos`,
      path: `/yugioh/${slug}`,
      ready: GAME_READY,
      storage: seededGame('all', someIds('yugioh', 'cards.json', 3), slug, 'yugioh'),
      check: imageFitsWithField,
    },
  ]),
  // La imagen es la carta entera (351 × 512, más alta que ancha) y la respuesta, un duelista.
  { name: 'yugioh-carta-insignia', path: '/yugioh/carta-insignia', ready: GAME_READY, check: imageFitsWithField },
  {
    name: 'yugioh-carta-insignia-3-fallos',
    path: '/yugioh/carta-insignia',
    ready: GAME_READY,
    storage: seededGame('all', someIds('yugioh', 'entities.json', 3), 'carta-insignia', 'yugioh'),
  },
  { name: 'yugioh-mayor-o-menor', path: '/yugioh/mayor-o-menor', ready: GAME_READY, check: optionsLayout },
  { name: 'yugioh-mayor-o-menor-elegida-1', path: '/yugioh/mayor-o-menor', ready: GAME_READY, check: afterPicking(0) },
  { name: 'yugioh-mayor-o-menor-elegida-2', path: '/yugioh/mayor-o-menor', ready: GAME_READY, check: afterPicking(1) },
  { name: 'yugioh-invocacion', path: '/yugioh/invocacion', ready: GAME_READY },
  {
    // Con 3 fallos ya se ven 4 materiales: tres cartas sin invocación, que nunca son la respuesta.
    name: 'yugioh-invocacion-3-fallos',
    path: '/yugioh/invocacion',
    ready: GAME_READY,
    storage: seededGame('all', neverAnswers('summon', 3, 'yugioh', 'cards.json'), 'invocacion', 'yugioh'),
  },
  // Ninguna invocación es de 5D's: con solo esa serie el modo no alcanza el pool mínimo.
  { name: 'yugioh-invocacion-sin-pool', path: '/yugioh/invocacion?s=5ds', check: showsPoolWarning },
  { name: 'yugioh-deck', path: '/yugioh/deck', ready: GAME_READY },
  {
    name: 'yugioh-deck-3-fallos',
    path: '/yugioh/deck',
    ready: GAME_READY,
    storage: seededGame('all', someIds('yugioh', 'entities.json', 3), 'deck', 'yugioh'),
  },
  // Línea de tiempo (2026-10-26): el mismo juego que el de Dragon Ball, con sus cuatro revisiones.
  { name: 'yugioh-linea-de-tiempo', path: '/yugioh/linea-de-tiempo', ready: GAME_READY, check: timelineLayout },
  { name: 'yugioh-linea-de-tiempo-arrastrar', path: '/yugioh/linea-de-tiempo', ready: GAME_READY, check: timelineDrag },
  { name: 'yugioh-linea-de-tiempo-confirmado', path: '/yugioh/linea-de-tiempo', ready: GAME_READY, check: timelineConfirm },
  { name: 'yugioh-linea-de-tiempo-terminado', path: '/yugioh/linea-de-tiempo', ready: GAME_READY, check: timelineFinish },
  // Sesión 14: la 404 propia y todos los motores jugados solo con el teclado (uno por motor; Línea de tiempo y
  // Conexiones ya lo comprueban en sus rutas). Yu-Gi-Oh repite el Clásico con el tema oscuro.
  { name: 'no-existe', path: '/no-existe', expectNotFound: true },
  { name: 'pokemon-no-existe', path: '/pokemon/no-existe', expectNotFound: true },
  { name: 'pokemon-clasico-teclado', path: '/pokemon/clasico', ready: GAME_READY, check: keyboardGuess },
  { name: 'pokemon-silueta-teclado', path: '/pokemon/silueta', ready: GAME_READY, check: keyboardGuess },
  { name: 'pokemon-descripcion-teclado', path: '/pokemon/descripcion', ready: GAME_READY, check: keyboardGuess },
  { name: 'pokemon-moveset-teclado', path: '/pokemon/moveset', ready: GAME_READY, check: keyboardGuess },
  { name: 'pokemon-mayor-o-menor-teclado', path: '/pokemon/mayor-o-menor', ready: GAME_READY, check: keyboardPick },
  { name: 'yugioh-duelista-teclado', path: '/yugioh/duelista', ready: GAME_READY, check: keyboardGuess },
  // Movimiento insignia con solo g3 (6 posibles): no alcanza el mínimo. Descripción ya no tiene una combinación sin pool
  // desde que las de g8 y g9 vienen de WikiDex (con solo g9 hay 120), así que el aviso se prueba con este modo y con Transformación.
  { name: 'pokemon-movimiento-insignia-sin-pool', path: '/pokemon/movimiento-insignia?s=g3', check: showsPoolWarning },
];

/** Tamaño mínimo de lo que se toca (SPEC 9.1, "Móvil"). */
const TOUCH_TARGET_PX = 44;

// --- Revisión de una página -------------------------------------------------

interface Result {
  problems: string[];
}

async function checkPage(
  browser: Browser,
  baseUrl: string,
  route: RouteCheck,
  viewport: Viewport,
): Promise<Result> {
  const phone = Math.min(viewport.width, viewport.height) < 500;
  // Sin service worker: las revisiones miden la página y no lo que el modo sin conexión tenga guardado (public/sw.js).
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    isMobile: phone,
    hasTouch: phone,
  });
  const problems: string[] = [];

  try {
    if (route.storage) {
      await context.addInitScript((entries: Record<string, string>) => {
        for (const [key, value] of Object.entries(entries)) window.localStorage.setItem(key, value);
      }, route.storage);
    }

    const page = await context.newPage();
    page.on('pageerror', (error) => problems.push(`error de página: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location().url;
      // La 404 propia responde con ese estado: el navegador lo avisa en consola, y es lo esperado.
      if (route.expectNotFound && url.endsWith(route.path) && message.text().includes('404')) return;
      problems.push(`error en consola: ${message.text()}${url ? ` (${url})` : ''}`);
    });
    page.on('request', (request) => {
      if (request.url().includes('/_next/image')) problems.push(`solicitud a /_next/image: ${request.url()}`);
    });

    const response = await page.goto(`${baseUrl}${route.path}`, { waitUntil: 'load' });
    if (route.expectNotFound && response?.status() !== 404) problems.push(`se esperaba un 404 y respondió ${response?.status()}`);
    if (!route.expectNotFound && response && response.status() >= 400) problems.push(`la página respondió ${response.status()}`);
    if (route.ready) await page.waitForSelector(route.ready, { timeout: 20_000 });
    else await page.waitForLoadState('networkidle');
    // Las imágenes cargan en diferido y las que están fuera de la vista (filas de una tabla larga)
    // no cargarían nunca: se piden todas y se espera a que terminen, con un tope de tiempo.
    await page.evaluate(
      (limitMs: number) =>
        Promise.race([
          Promise.all(
            Array.from(document.images).map((image) => {
              image.loading = 'eager';
              return image.complete
                ? null
                : new Promise((resolve) => {
                    image.addEventListener('load', resolve, { once: true });
                    image.addEventListener('error', resolve, { once: true });
                  });
            }),
          ),
          new Promise((resolve) => setTimeout(resolve, limitMs)),
        ]),
      10_000,
    );

    // Pasos propios de la pantalla (abrir un modal…), antes de medir y fotografiar.
    if (route.before) problems.push(...(await route.before(page, { phone })));
    if (route.check) problems.push(...(await route.check(page, { phone })));

    // Desborde horizontal de la página.
    const widths = await page.evaluate(() => ({
      window: window.innerWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    // Se compara contra el ancho del viewport que se pidió, no contra `window.innerWidth`: en un
    // teléfono, si el contenido no cabe el navegador ensancha la ventana (el ancho de layout) y
    // la página y la ventana crecen juntas, así que comparar entre sí no detectaría nada.
    const measured = Math.max(widths.document, widths.body, widths.window);
    if (measured > viewport.width) {
      problems.push(`desborde horizontal: la página mide ${measured} px en un viewport de ${viewport.width} px`);
    }

    // Lo que se toca, en teléfono: al menos 44 × 44 px. Se mide con las animaciones de entrada ya terminadas (un botón que
    // crece desde el 60 % al aparecer mediría 26 px a mitad de camino); las que se repiten siempre no se esperan.
    if (phone) {
      await page.evaluate(() => {
        for (const animation of document.getAnimations()) {
          if (animation.effect?.getComputedTiming().iterations !== Infinity) animation.finish();
        }
      });
      const small = await page.evaluate((minimum: number) => {
        const targets = document.querySelectorAll<HTMLElement>('button, a[href], [role="option"]');
        const found: string[] = [];
        for (const element of targets) {
          const box = element.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          // Los íconos de una celda (las naturalezas de Naruto) piden el mínimo de WCAG 2.5.8, 24 px; los términos dentro de un
          // texto entran en su excepción para objetivos en línea (miden lo que la letra). Ninguno pide los 44 px del resto.
          if (element.closest('[data-inline-targets]')) {
            const icons = element.closest('[data-natures]') !== null;
            if (icons && (box.width < 23.5 || box.height < 23.5)) found.push(`ícono "${(element.getAttribute('aria-label') ?? '').slice(0, 30)}" mide ${Math.round(box.width)}×${Math.round(box.height)} px`);
            continue;
          }
          if (box.width < minimum - 0.5 || box.height < minimum - 0.5) {
            const label = (element.textContent ?? '').trim().slice(0, 30) || element.tagName.toLowerCase();
            found.push(`"${label}" mide ${Math.round(box.width)}×${Math.round(box.height)} px`);
          }
        }
        return found;
      }, TOUCH_TARGET_PX);
      problems.push(...small.map((text) => `área táctil chica: ${text}`));
    }

    const file = path.join(OUT_DIR, route.name, `${viewport.name}.png`);
    await mkdir(path.dirname(file), { recursive: true });
    // Antes de la captura terminan las animaciones cortas (la entrada a un modo del tema, por ejemplo); las
    // que se repiten siempre, como las nubes del fondo, no se esperan.
    await page
      .waitForFunction(
        () =>
          document
            .getAnimations()
            .every((animation) => animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity),
        null,
        { timeout: 3000 },
      )
      .catch(() => undefined);
    // Con un modal abierto se fotografía lo que se ve en pantalla; el resto, la página entera.
    await page.screenshot({ path: file, fullPage: !route.before });
  } catch (error) {
    problems.push(`no se pudo revisar: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await context.close();
  }

  return { problems };
}

/**
 * En Windows, después de cientos de cargas, el navegador a veces se queda sin sockets libres y una solicitud a
 * /_next/static/ falla con net::ERR_NO_BUFFER_SPACE. Es un problema del equipo, no de la página (cada corrida
 * falla en una combinación distinta): esa combinación se vuelve a revisar tras una pausa. Se informa el
 * resultado del último intento, así que cualquier otro problema sigue contando.
 */
const TRANSIENT_NETWORK_ERROR = 'net::ERR_NO_BUFFER_SPACE';
const TRANSIENT_RETRIES = 2;
const TRANSIENT_PAUSE_MS = 3_000;

async function checkPageWithRetry(
  browser: Browser,
  baseUrl: string,
  route: RouteCheck,
  viewport: Viewport,
): Promise<Result & { retries: number }> {
  for (let retries = 0; ; retries++) {
    const result = await checkPage(browser, baseUrl, route, viewport);
    const transient = result.problems.some((problem) => problem.includes(TRANSIENT_NETWORK_ERROR));
    if (!transient || retries === TRANSIENT_RETRIES) return { ...result, retries };
    await new Promise((resolve) => setTimeout(resolve, TRANSIENT_PAUSE_MS));
  }
}

/**
 * Toda ruta del sitemap (el inicio, cada franquicia y cada modo que se puede jugar) tiene que estar registrada en
 * ROUTES: así una página nueva no se queda sin revisar en los 8 viewports.
 */
async function sitemapCoverage(baseUrl: string): Promise<string[]> {
  const response = await fetch(`${baseUrl}/sitemap.xml`);
  if (!response.ok) return [`/sitemap.xml respondió ${response.status}`];
  const xml = await response.text();
  const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]).pathname);
  if (paths.length === 0) return ['/sitemap.xml no lista ninguna ruta'];
  const covered = new Set(ROUTES.map((route) => route.path.split('?')[0]));
  return paths.filter((pathname) => !covered.has(pathname)).map((pathname) => `la ruta ${pathname} del sitemap no está registrada en ROUTES`);
}

// --- Programa ---------------------------------------------------------------

/**
 * Con ONLY=teclado,pokedex solo se revisan las rutas cuyo nombre contiene alguna de esas palabras (y no se comprueba
 * el sitemap ni se vacían las capturas de las demás): para repetir rápido unas pocas rutas. Sin ONLY, todas.
 */
const ONLY = process.env.ONLY?.split(',').filter((word) => word !== '') ?? [];
// Una franquicia "Próximamente" (`comingSoon` en data/mode.json) está bloqueada: sus rutas dan 404, así que no se revisan como juego;
// en su lugar se comprueba que respondan 404.
const COMING_SOON = (JSON.parse(readFileSync(path.join(ROOT, 'data', 'mode.json'), 'utf8')) as Array<{ slug: string; comingSoon?: boolean }>)
  .filter((section) => section.comingSoon === true)
  .map((section) => section.slug);
// Un modo o una franquicia apagados (`status: false`) tampoco existen: sus rutas dan 404 y no se revisan como juego.
const SECTIONS = JSON.parse(readFileSync(path.join(ROOT, 'data', 'mode.json'), 'utf8')) as Array<{ slug: string; status: boolean; modes: Array<{ slug: string; status: boolean }> }>;
const OFF_PREFIXES = [
  ...COMING_SOON.map((slug) => `/${slug}`),
  ...SECTIONS.filter((section) => !section.status).map((section) => `/${section.slug}`),
  ...SECTIONS.flatMap((section) => section.modes.filter((mode) => !mode.status).map((mode) => `/${section.slug}/${mode.slug}`)),
];
const isOff = (route: RouteCheck) => OFF_PREFIXES.some((prefix) => route.path === prefix || route.path.startsWith(`${prefix}/`) || route.path.startsWith(`${prefix}?`));
const ACTIVE_ROUTES = [
  ...ROUTES.filter((route) => route.expectNotFound === true || !isOff(route)),
  ...COMING_SOON.flatMap((slug): RouteCheck[] => [
    { name: `${slug}-bloqueado`, path: `/${slug}`, expectNotFound: true },
    { name: `${slug}-bloqueado-modo`, path: `/${slug}/duelista`, expectNotFound: true },
  ]),
];
const SELECTED = ONLY.length === 0 ? ACTIVE_ROUTES : ACTIVE_ROUTES.filter((route) => ONLY.some((word) => route.name.includes(word)));

async function main(): Promise<void> {
  if (ONLY.length === 0) await rm(OUT_DIR, { recursive: true, force: true });
  const server = await startServer();
  let browser: Browser | undefined;

  try {
    const launched = await launchBrowser();
    browser = launched.browser;
    console.log(`Navegador: ${launched.label}. Servidor: ${server.baseUrl}`);
    console.log(`Revisando ${SELECTED.length} rutas en ${VIEWPORTS.length} viewports…\n`);

    const failures: string[] = ONLY.length === 0 ? await sitemapCoverage(server.baseUrl) : [];
    const grid: string[] = [];
    const nameWidth = Math.max(...SELECTED.map((route) => route.name.length));
    grid.push(`${'ruta'.padEnd(nameWidth)}  ${VIEWPORTS.map((viewport) => viewport.name.padStart(9)).join(' ')}`);

    let retried = 0;
    for (const route of SELECTED) {
      const cells: string[] = [];
      for (const viewport of VIEWPORTS) {
        const { problems, retries } = await checkPageWithRetry(browser, server.baseUrl, route, viewport);
        retried += retries;
        cells.push((problems.length === 0 ? 'ok' : 'FALLA').padStart(9));
        for (const problem of new Set(problems)) failures.push(`${route.name} @ ${viewport.name}: ${problem}`);
      }
      grid.push(`${route.name.padEnd(nameWidth)}  ${cells.join(' ')}`);
    }

    console.log(grid.join('\n'));
    console.log(`\nCapturas en ${path.relative(ROOT, OUT_DIR)}${path.sep}`);
    if (retried > 0) console.log(`Reintentos por ${TRANSIENT_NETWORK_ERROR}: ${retried}`);

    if (failures.length > 0) {
      console.error(`\n${failures.length} problema(s):`);
      for (const failure of failures) console.error(`  - ${failure}`);
      process.exitCode = 1;
    } else {
      console.log('\nTodo en orden.');
    }
  } finally {
    await browser?.close();
    server.stop();
  }
}

main().catch((error: unknown) => {
  console.error(`\nERROR: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
