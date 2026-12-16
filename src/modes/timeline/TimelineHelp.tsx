import { es } from '@/i18n/es';
import styles from './TimelineHelp.module.scss';
import { attemptsOf, levelsOf } from './logic';
import type { TimelineConfig } from './types';

interface TimelineHelpProps {
  config: TimelineConfig;
}

/** Lo que la línea de tiempo aporta al "Cómo se juega": cómo se ordenan los sucesos y los intentos. */
export function TimelineHelp({ config }: TimelineHelpProps) {
  const levels = levelsOf(config);
  const several = levels.length > 1;
  return (
    <div className={styles.root}>
      <p>{es.timeline.help.goal}</p>
      <p>
        {several
          ? es.timeline.help.attemptsLevels(
              levels.map((level) => level.count),
              levels.map((level) => level.attempts ?? attemptsOf(config)),
            )
          : es.timeline.help.attempts(attemptsOf(config))}
      </p>
      <p>{es.timeline.help.feedback}</p>
    </div>
  );
}
