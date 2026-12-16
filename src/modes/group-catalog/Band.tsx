import { VisuallyHidden } from '@/components/VisuallyHidden';
import type { Entity } from '@/engine/types';
import { es } from '@/i18n/es';
import styles from './Band.module.scss';
import { TileFace } from './TileFace';

/** Cómo se ve cada integrante en una banda (atributo `sizes`): el mismo valor sirve para precargar las imágenes de las formas. */
export const BAND_SIZES = '8rem';

interface BandProps {
  category: string;
  name: string;
  members: readonly string[];
  byId: ReadonlyMap<string, Entity>;
  /** Su color, de 1 a 5. Sin él, la banda es neutra. */
  tone?: number;
  /** Si es un grupo de formas: la imagen de cada integrante, en lugar de la de siempre. */
  images?: Readonly<Record<string, string>>;
  /** Un grupo que no se encontró: se muestra al perder, en las filas que quedaban. */
  missed?: boolean;
}

/**
 * Un grupo ya revelado. Es una fila de la grilla del tablero (ver `TileGrid.module.scss`): ocupa el ancho entero y el alto de
 * una fila de casillas, y cada integrante queda en la columna que ocupaba su casilla.
 */
export function Band({ category, name, members, byId, tone, images, missed = false }: BandProps) {
  return (
    <div className={styles.band} role="group" aria-label={`${category}: ${name}`} data-band="true" data-tone={tone} data-missed={missed || undefined}>
      <p className={styles.title}>
        <span className={styles.category}>{category}</span>
        <span className={styles.separator} aria-hidden="true"> · </span>
        <span className={styles.name}>{name}</span>
        {missed && <VisuallyHidden> ({es.groupPuzzle.missedGroup})</VisuallyHidden>}
      </p>
      <ul className={styles.members}>
        {members.map((id) => (
          <li key={id} className={styles.member}>
            <TileFace entity={byId.get(id)} id={id} sizes={BAND_SIZES} image={images?.[id]} />
          </li>
        ))}
      </ul>
    </div>
  );
}
