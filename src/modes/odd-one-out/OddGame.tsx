'use client';

import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AttemptRules } from '@/components/game-shell/AttemptRules';
import { AttemptsStatus } from '@/components/game-shell/AttemptsStatus';
import { GameShell } from '@/components/game-shell/GameShell';
import { DockAction, useDockTarget } from '@/components/game-shell/GameDock';
import { SHARE_MARKS } from '@/components/game-shell/share';
import { SurrenderButton } from '@/components/game-shell/SurrenderButton';
import type { FinishReport, GameSession, GameShellProps } from '@/components/game-shell/types';
import { useSurrender } from '@/components/game-shell/useSurrender';
import { useSound } from '@/components/skin/useSound';
import { Button } from '@/components/ui/Button';
import { InfoTip } from '@/components/ui/InfoTip';
import { useMissBuzz } from '@/components/useHaptics';
import { getLocalStorage, readState, writeState } from '@/engine/storage';
import type { Entity } from '@/engine/types';
import { es } from '@/i18n/es';
import boardStyles from '../group-catalog/Board.module.scss';
import { MIN_GROUPS, type Catalog } from '../group-catalog/catalog';
import { Lives } from '../group-catalog/Lives';
import { OptionRow } from '../group-catalog/OptionRow';
import { TileFace } from '../group-catalog/TileFace';
import gridStyles from '../group-catalog/TileGrid.module.scss';
import type { CatalogGroup } from '../group-catalog/types';
import { useCatalog } from '../group-catalog/useCatalog';
import { useDifficulty } from '../group-catalog/useStoredOption';
import { buildRounds, DEFAULT_LIVES, progressOf, restorePicks, ROUNDS, type Round } from './logic';
import styles from './OddGame.module.scss';
import type { OddDifficulty, OddOneOutConfig } from './types';

const copy = es.oddOneOut;
/** En el teléfono, cuánto queda a la vista la última ronda antes de abrir la hoja del resultado. */
const LAST_ROUND_READ_MS = 2200;

type Props = Pick<GameShellProps, 'franchise' | 'mode' | 'modes'> & {
  config: OddOneOutConfig;
  entities: readonly Entity[];
  groups: readonly CatalogGroup[];
};

/** Impostor: el motor `odd-one-out` sobre el marco común. Cada dificultad es otro reto del día (`d1`, `d2`, `d3`). */
export function OddGame({ franchise, mode, modes, config, entities, groups }: Props) {
  const lives = useContext(AttemptRules)?.base ?? DEFAULT_LIVES;
  const [level, setLevel] = useDifficulty(franchise.slug, mode.slug, config.difficulties.length);
  const catalogFor = useCatalog(groups, entities);
  const byId = useMemo(() => new Map(entities.map((entity) => [entity.id, entity])), [entities]);
  const poolSize = useCallback((active: readonly string[]) => catalogFor(active).usable.length, [catalogFor]);

  return (
    <GameShell
      franchise={franchise}
      mode={mode}
      modes={modes}
      resultKind="score"
      minimumPool={MIN_GROUPS}
      poolSize={poolSize}
      yesterday={() => null}
      variant={`d${level + 1}`}
      help={
        <>
          <p>{copy.help.goal(ROUNDS)}</p>
          <p>{copy.help.lives(lives)}</p>
          <p>{copy.help.reveal}</p>
          <p>{copy.help.disguise}</p>
          <p>{es.groupModes.levelsHelp}</p>
          <p>{es.groupModes.doubtfulHelp}</p>
        </>
      }
      beforeGame={() => (
        <div className={boardStyles.status}>
          <OptionRow
            title={es.groupModes.difficulty}
            options={config.difficulties.map((_, index) => ({ value: String(index), label: es.groupModes.levels[index] ?? String(index + 1) }))}
            selected={String(level)}
            onSelect={(value) => setLevel(Number(value))}
          />
          <InfoTip compact text={es.groupModes.levelsHelp} label={es.help.button(es.groupModes.difficulty)} hideInApp />
        </div>
      )}
    >
      {(session) => (
        <OddSession session={session} catalog={catalogFor(session.active)} difficulty={config.difficulties[level]} byId={byId} lives={lives} levelName={es.groupModes.levels[level] ?? ''} />
      )}
    </GameShell>
  );
}

interface SessionProps {
  session: GameSession;
  catalog: Catalog;
  difficulty: OddDifficulty;
  byId: ReadonlyMap<string, Entity>;
  lives: number;
  levelName: string;
}

function OddSession({ catalog, difficulty, ...rest }: SessionProps) {
  const { franchise, mode, filterKey, day } = rest.session;
  const rounds = useMemo(() => buildRounds(catalog, { franchise, mode, filterKey, day }, difficulty), [catalog, difficulty, franchise, mode, filterKey, day]);
  if (rounds === null) return <p role="status">{es.groupModes.noPuzzle}</p>;
  return <OddBoard {...rest} rounds={rounds} />;
}

/**
 * Las rondas de un reto. En escritorio un clic elige; en el teléfono el toque marca y el botón de la barra confirma (SPEC
 * 9.3). Después de cada elección queda a la vista qué compartían los otros cinco, hasta pasar a la siguiente.
 */
function OddBoard({ session, rounds, byId, lives, levelName }: Omit<SessionProps, 'catalog' | 'difficulty'> & { rounds: readonly Round[] }) {
  const { onFinish } = session;
  const { lost: surrendered, surrender } = useSurrender(session);
  const play = useSound();
  const phone = useDockTarget() !== null;

  const [picks, setPicks] = useState(() => restorePicks(readState(getLocalStorage(), session)?.attempts, rounds, lives));
  const [marked, setMarked] = useState<string | null>(null);
  // La ronda recién jugada, que sigue a la vista hasta tocar "Siguiente ronda".
  const [revealing, setRevealing] = useState(false);
  const progress = useMemo(() => progressOf(picks, rounds, lives), [picks, rounds, lives]);
  const over = progress.over || surrendered;
  useMissBuzz(progress.mistakes);

  const nameOf = (id: string) => byId.get(id)?.name.es ?? id;
  const index = revealing ? picks.length - 1 : picks.length;
  const round = rounds[Math.min(index, rounds.length - 1)];
  const picked = revealing ? picks[index] : null;
  const playing = !over || revealing;

  const reportOf = (next: readonly string[], fresh: boolean): FinishReport => {
    const { hits, won, results } = progressOf(next, rounds, lives);
    return {
      won,
      fresh,
      attempts: next.length,
      score: hits,
      title: won ? copy.won : copy.lost,
      answerIsSentence: true,
      answer: { label: copy.result(hits, rounds.length) },
      summary: levelName,
      grid: [results.map((hit) => (hit ? SHARE_MARKS.correct : SHARE_MARKS.incorrect)).join('')],
      shareLine: copy.shareLine(levelName, hits, rounds.length),
      keepScroll: true,
      sheetDelayMs: LAST_ROUND_READ_MS,
    };
  };

  const [restored] = useState(() => (over ? reportOf(picks, false) : null));
  useEffect(() => {
    if (restored) onFinish(restored);
  }, [restored, onFinish]);

  function answer(id: string) {
    if (over || revealing) return;
    const next = [...picks, id];
    const state = progressOf(next, rounds, lives);
    play(id === round.odd ? 'reveal' : 'miss');
    setPicks(next);
    setMarked(null);
    setRevealing(true);
    writeState(getLocalStorage(), session, { attempts: next, result: state.won ? 'won' : state.over ? 'lost' : 'playing' });
    if (state.over) onFinish(reportOf(next, true));
  }

  return (
    <div className={boardStyles.root} data-game-ready="true" data-over={over}>
      {playing && (
        <>
          <div className={boardStyles.header}>
            <h2 className={boardStyles.instructions}>{copy.question}</h2>
            <AttemptsStatus>
              <div className={boardStyles.status}>
                <span>{copy.round(index + 1, rounds.length)}</span>
                <Lives left={lives - progress.mistakes} total={lives} label={es.groupModes.lives(lives - progress.mistakes, lives)} />
                {!over && (
                  <SurrenderButton
                    scored
                    onConfirm={() => {
                      setRevealing(false);
                      surrender(picks, reportOf(picks, true));
                    }}
                  />
                )}
              </div>
            </AttemptsStatus>
          </div>

          <div className={gridStyles.grid} data-cols={3} role="group" aria-label={copy.gridLabel}>
            {round.tiles.map((id) => {
              const state = !revealing ? undefined : id === round.odd ? 'right' : id === picked ? 'wrong' : undefined;
              return (
                <button
                  key={id}
                  type="button"
                  className={gridStyles.tile}
                  data-tile="true"
                  data-state={state}
                  aria-pressed={phone && !revealing ? marked === id : undefined}
                  disabled={revealing}
                  onClick={() => (phone ? setMarked(marked === id ? null : id) : answer(id))}
                >
                  <TileFace entity={byId.get(id)} id={id} sizes="(min-width: 48rem) 10rem, 32vw" />
                  {state === 'wrong' && <span className={gridStyles.mark} aria-hidden="true">✕</span>}
                </button>
              );
            })}
          </div>

          <div className={styles.reveal} role="status" data-visible={revealing}>
            {revealing && (
              <>
                <p className={boardStyles.feedback} data-kind={picked === round.odd ? 'good' : 'bad'}>{picked === round.odd ? copy.right : copy.wrong(nameOf(round.odd))}</p>
                <p className={styles.reason}>{copy.reason(round.reasons)}</p>
              </>
            )}
          </div>

          {/* El lugar del botón está reservado antes de revelar: la página no salta. */}
          {!over && !phone && <div className={styles.next}>{revealing && <Button onClick={() => setRevealing(false)}>{copy.next}</Button>}</div>}
          {!over && revealing && <DockAction label={copy.next} onClick={() => setRevealing(false)} />}
          {!over && !revealing && <DockAction label={marked === null ? copy.pick : copy.confirm} disabled={marked === null} onClick={() => marked !== null && answer(marked)} />}
        </>
      )}

      {over && picks.length > 0 && (
        <section className={boardStyles.section} aria-label={copy.roundsTitle}>
          <h2 className={boardStyles.sectionTitle}>{copy.roundsTitle}</h2>
          <ol className={styles.rounds}>
            {progress.results.map((hit, position) => (
              <li key={position} className={styles.round} data-hit={hit}>
                <span className={styles.thumb}><TileFace entity={byId.get(rounds[position].odd)} id={rounds[position].odd} sizes="3rem" /></span>
                <span className={styles.roundText}>
                  <strong>{nameOf(rounds[position].odd)}</strong>
                  <span>{rounds[position].reasons[0]}</span>
                </span>
                <span className={styles.roundMark} role="img" aria-label={hit ? copy.stateHit : copy.stateMiss}>{hit ? '✓' : '✕'}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
