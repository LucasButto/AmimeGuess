import { ContentImage } from '@/components/ContentImage';
import type { Entity } from '@/engine/types';
import styles from './TileFace.module.scss';

const SOFT_HYPHEN = '\u00AD';
const VOWELS = /[aeiouáéíóúüy]/i;
/** Un nombre de menos letras que estas entra entero en una casilla del teléfono: no hace falta partirlo. */
const BREAKABLE_FROM = 9;

/**
 * Un guion suave en la mitad de un nombre largo, entre una vocal y una consonante. Solo se ve si el nombre no entra en el
 * renglón: pasa a dos mitades parejas ("Hitmo-nchan") en vez de dejar una letra sola abajo.
 */
export function softBreak(name: string): string {
  if (name.length < BREAKABLE_FROM || /[\s-]/.test(name)) return name;
  const middle = name.length / 2;
  let best = -1;
  for (let at = 3; at <= name.length - 3; at++) {
    if (VOWELS.test(name[at - 1]) && !VOWELS.test(name[at]) && (best < 0 || Math.abs(at - middle) < Math.abs(best - middle))) best = at;
  }
  const at = best < 0 ? Math.round(middle) : best;
  return `${name.slice(0, at)}${SOFT_HYPHEN}${name.slice(at)}`;
}

interface TileFaceProps {
  entity: Entity | undefined;
  /** Por si el id no tiene entidad: lo que se escribe. */
  id: string;
  /** Ancho con que se ve, para elegir el archivo. */
  sizes?: string;
  /** Otra imagen en lugar de la de la entidad (la forma que nombra un grupo de formas). */
  image?: string;
  /** El nombre va debajo de la casilla, por fuera: la imagen usa todo su alto. */
  captionOutside?: boolean;
}

/** Lo que muestra una casilla: la imagen y el nombre debajo (adentro o por fuera), siempre. Sin imagen, solo el nombre. */
export function TileFace({ entity, id, sizes = '(min-width: 48rem) 9rem, 24vw', image, captionOutside }: TileFaceProps) {
  const name = entity?.name.es ?? id;
  const stem = image ?? entity?.image;
  if (!stem) return <span className={styles.name}>{name}</span>;
  return (
    <span className={styles.face} data-caption={captionOutside ? 'outside' : undefined}>
      <ContentImage className={styles.image} stem={stem} alt="" sizes={sizes} priority />
      <span className={styles.caption}>{softBreak(name)}</span>
    </span>
  );
}
