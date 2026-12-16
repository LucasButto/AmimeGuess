import { useContext } from 'react';
import { AttemptRules } from '@/components/game-shell/AttemptRules';
import { useVersusUnlimited } from '@/components/game-shell/versus';
import { es } from '@/i18n/es';
import styles from './QuizHelp.module.scss';
import { DEFAULT_ATTEMPTS } from './types';

/** Lo que el Quiz aporta al "Cómo se juega": la pregunta del día, los intentos y el retrato al pasar el cursor. */
export function QuizHelp() {
  const rules = useContext(AttemptRules);
  // En una sala la partida no tiene límite: se puede elegir otra opción y cada una cuenta como un intento.
  const unlimited = useVersusUnlimited();
  return (
    <div className={styles.root}>
      <p>{es.quiz.help.goal}</p>
      <p>{unlimited ? es.quiz.help.attemptsVersus : es.quiz.help.attempts(rules?.base ?? DEFAULT_ATTEMPTS)}</p>
      <p>{es.quiz.help.hover}</p>
    </div>
  );
}
