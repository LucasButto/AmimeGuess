import { useContext } from 'react';
import { AttemptRules } from '@/components/game-shell/AttemptRules';
import { useVersusVariant } from '@/components/versus/VersusGameContext';
import { es } from '@/i18n/es';
import styles from './HigherLowerHelp.module.scss';
import type { HigherLowerConfig } from './types';

interface HigherLowerHelpProps {
  config: HigherLowerConfig;
}

/** Lo que Mayor o Menor aporta al "Cómo se juega": cuándo se gana y se pierde, y que se puede elegir la medida. */
export function HigherLowerHelp({ config }: HigherLowerHelpProps) {
  const mistakes = useContext(AttemptRules)?.base ?? 1;
  // En una sala la meta y los fallos perdonados los fijan las opciones de la sala: están escritos en "En esta sala", y acá no se repite lo de siempre.
  const inVersus = useVersusVariant() !== null;
  return (
    <div className={styles.root}>
      {!inVersus && (
        <>
          <p>{mistakes === 1 ? es.higherLower.help.goal : es.higherLower.help.goalWithMistakes(mistakes)}</p>
          <p>{es.higherLower.help.infinite}</p>
        </>
      )}
      {config.metrics.length > 1 && <p>{es.higherLower.help.metrics}</p>}
      {/* Solo las medidas que necesitan una aclaración. */}
      {config.metrics.map((metric) => metric.note && <p key={metric.key}>{metric.label}: {metric.note}</p>)}
    </div>
  );
}
