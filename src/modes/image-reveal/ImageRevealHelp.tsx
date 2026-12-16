import { es } from '@/i18n/es';
import styles from './ImageRevealHelp.module.scss';
import type { RevealVariant } from './types';

interface ImageRevealHelpProps {
  variant: RevealVariant;
}

/** Lo que el motor de imagen aporta al "Cómo se juega": cómo se revela la imagen y qué se puede apagar. */
export function ImageRevealHelp({ variant }: ImageRevealHelpProps) {
  return (
    <div className={styles.root}>
      <section>
        <h3 className={styles.title}>{es.imageReveal.help.stepsTitle}</h3>
        <p>{es.imageReveal.help.steps}</p>
        {/* Con una silueta ampliada no hay colores que mostrar. */}
        {variant !== 'zoom-silhouette' && <p>{es.imageReveal.help.colors}</p>}
      </section>
    </div>
  );
}
