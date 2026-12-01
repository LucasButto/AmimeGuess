'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { GameShell } from '@/components/game-shell/GameShell';
import { AttemptsStatus } from '@/components/game-shell/AttemptsStatus';
import { DockAction, useDockTarget } from '@/components/game-shell/GameDock';
import { scrollIntoViewNearest } from '@/components/game-shell/scrollIntoView';
import { SHARE_MARKS } from '@/components/game-shell/share';
import { SurrenderButton } from '@/components/game-shell/SurrenderButton';
import { useSurrender } from '@/components/game-shell/useSurrender';
import type { FinishReport, GameSession, GameShellProps } from '@/components/game-shell/types';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { InfoTip } from '@/components/ui/InfoTip';
import { useSound } from '@/components/skin/useSound';
import { useHaptics } from '@/components/useHaptics';
import { getLocalStorage, readState, STORAGE_PREFIX, writeState } from '@/engine/storage';
import type { Entity } from '@/engine/types';
import { es } from '@/i18n/es';
import { ColorCanvas } from './ColorCanvas';
import { ColorControls } from './ColorControls';
import { hsvToRgb, rgbToHex } from './color';
import { advance, averageOf, beatsGoal, confirmRound, DEFAULT_LEVEL, drawRounds, hintRange, isFinished, LEVELS, poolOf, poolSizeOf, restoreState, ROUNDS, shareMarkOf, type DrawnRound } from './logic';
import type { ColorGuessConfig, ColorPart, ColorState, Hsv } from './types';
import styles from './ColorGuessGame.module.scss';

const copy = es.colorGuess;

type Props = Pick<GameShellProps, 'franchise' | 'mode' | 'modes'> & {
  config: ColorGuessConfig;
  entities: readonly Entity[];
  parts: readonly ColorPart[];
};

const levelKey = (franchise: string, mode: string) => `${STORAGE_PREFIX}:level:${franchise}:${mode}`;

function readLevel(franchise: string, mode: string): number {
  try {
    const value = getLocalStorage()?.getItem(levelKey(franchise, mode));
    const level = Number(value);
    return value !== null && value !== undefined && Number.isInteger(level) && level >= 0 && level < LEVELS ? level : DEFAULT_LEVEL;
  } catch {
    return DEFAULT_LEVEL;
  }
}

/**
 * El modo Color (SPEC "Modo Color"): tres rondas por día y por dificultad, cada una con un personaje y una parte para
 * pintar con tono, saturación y brillo. La dificultad es una variante de la partida (`d1` a `d3`): otro reto y otro estado.
 */
export function ColorGuessGame({ franchise, mode, modes, config, entities, parts }: Props) {
  const [level, setLevel] = useState(() => readLevel(franchise.slug, mode.slug));
  const settingsId = useId();
  const poolSize = useCallback((active: readonly string[]) => poolSizeOf(poolOf(parts, entities, active)), [parts, entities]);
  const choose = (index: number) => {
    setLevel(index);
    try {
      getLocalStorage()?.setItem(levelKey(franchise.slug, mode.slug), String(index));
    } catch {
      // Preferencia opcional.
    }
  };
  return (
    <GameShell
      franchise={franchise}
      mode={mode}
      modes={modes}
      minimumPool={ROUNDS}
      poolSize={poolSize}
      yesterday={() => null}
      variant={`d${level + 1}`}
      help={<>{copy.help(config.goals).map((text) => <p key={text}>{text}</p>)}</>}
      beforeGame={() => (
        <section className={styles.settings} aria-labelledby={settingsId}>
          <div className={styles.settingsHeader}>
            <h2 className={styles.settingsTitle} id={settingsId}>{copy.difficulty}</h2>
            <InfoTip compact text={copy.difficultyHelp} label={es.help.button(copy.difficulty)} />
          </div>
          <div className={styles.levels}>
            {config.goals.map((goal, index) => (
              <Chip key={copy.levels[index]} pressed={level === index} onClick={() => choose(index)}>
                {copy.levels[index]}
                <span className={styles.levelDetail}>{copy.levelGoal(goal)}</span>
              </Chip>
            ))}
          </div>
        </section>
      )}
    >
      {(session) => <ColorGuessSession session={session} config={config} level={level} entities={entities} pool={poolOf(parts, entities, session.active)} />}
    </GameShell>
  );
}

function ColorGuessSession({ session, config, level, entities, pool }: { session: GameSession; config: ColorGuessConfig; level: number; entities: readonly Entity[]; pool: readonly ColorPart[] }) {
  const rounds = useMemo(() => drawRounds(pool, session), [pool, session]);
  if (rounds.length < ROUNDS) return <p role="status">{copy.noRounds}</p>;
  return <ColorGuessBoard session={session} config={config} level={level} entities={entities} rounds={rounds} />;
}

export function ColorGuessBoard({ session, config, level, entities, rounds }: { session: GameSession; config: ColorGuessConfig; level: number; entities: readonly Entity[]; rounds: readonly DrawnRound[] }) {
  const goal = config.goals[level];
  const levelName = copy.levels[level];
  const byId = useMemo(() => new Map(entities.map((entity) => [entity.id, entity])), [entities]);
  const [state, setState] = useState<ColorState>(() => restoreState(readState(getLocalStorage(), session), rounds, config.scale));
  const stateRef = useRef(state);
  const { lost, surrender } = useSurrender(session);
  const play = useSound();
  const buzz = useHaptics();
  const dock = useDockTarget();
  const [askingHint, setAskingHint] = useState(false);

  const finished = isFinished(state);
  const over = finished || lost;
  const index = Math.min(state.draft.advanced, ROUNDS - 1);
  const round = rounds[index];
  const entity = byId.get(round.part.entity);
  const name = entity?.name.es ?? round.part.entity;
  const record = state.rounds[index];
  const revealed = record !== undefined && !finished;
  const pick = state.draft.pick;
  const hint = revealed ? record.hint : state.draft.hint;
  const band = hint ? hintRange(round.part.answer, round.hintOffset) : null;
  const scores = state.rounds.map((item) => item.score);
  const average = averageOf(scores);

  const reportOf = useCallback(
    (next: ColorState, fresh: boolean): FinishReport => {
      const nextScores = next.rounds.map((item) => item.score);
      const nextAverage = averageOf(nextScores);
      const won = beatsGoal(nextAverage, goal);
      const marks = Array.from({ length: ROUNDS }, (_, position) => SHARE_MARKS[shareMarkOf(nextScores[position] ?? 0)]).join('');
      return {
        won,
        fresh,
        attempts: ROUNDS,
        title: won ? copy.won : copy.lost,
        answerIsSentence: true,
        answer: { label: copy.result(nextAverage, goal) },
        summary: copy.summary(levelName, Array.from({ length: ROUNDS }, (_, position) => nextScores[position] ?? 0)),
        grid: [marks],
        shareLine: copy.shareLine(levelName, nextAverage),
      };
    },
    [goal, levelName],
  );

  // Una partida ya terminada al recargar (con las 3 rondas o rendida): el marco muestra el resumen sin volver a sumarla.
  const [restored] = useState(() => (over ? reportOf(state, false) : null));
  const onFinish = session.onFinish;
  useEffect(() => {
    if (restored) onFinish(restored);
  }, [restored, onFinish]);

  const save = useCallback(
    (next: ColorState) => {
      const result = isFinished(next) ? (beatsGoal(averageOf(next.rounds.map((item) => item.score)), goal) ? 'won' : 'lost') : 'playing';
      writeState(getLocalStorage(), session, { attempts: [...next.rounds], draft: next.draft, result });
    },
    [session, goal],
  );

  function commit(next: ColorState) {
    stateRef.current = next;
    setState(next);
    save(next);
  }

  // Mientras se arrastra, lo elegido se guarda con una pausa corta (y al soltar, enseguida).
  useEffect(() => {
    if (over) return;
    const timer = window.setTimeout(() => save(stateRef.current), 300);
    return () => window.clearTimeout(timer);
  }, [state, save, over]);

  function setPick(next: Hsv) {
    if (over || revealed) return;
    const value = { ...stateRef.current, draft: { ...stateRef.current.draft, pick: next } };
    stateRef.current = value;
    setState(value);
  }

  // En el teléfono, al confirmar se baja lo justo para ver los dos colores y el puntaje.
  const resultRef = useRef<HTMLElement>(null);
  const [justConfirmed, setJustConfirmed] = useState(false);
  useEffect(() => {
    if (justConfirmed && dock) scrollIntoViewNearest(resultRef.current);
  }, [justConfirmed, dock]);

  function confirm() {
    const before = stateRef.current;
    if (over || before.rounds.length !== before.draft.advanced) return;
    const next = confirmRound(before, round, config.scale);
    const score = next.rounds.at(-1)?.score ?? 0;
    play(score >= 8 ? 'reveal' : 'miss');
    buzz(score >= 5 ? 'hit' : 'miss');
    setAskingHint(false);
    setJustConfirmed(true);
    commit(next);
  }

  function goOn() {
    const before = stateRef.current;
    if (over) return;
    const next = advance(before);
    setJustConfirmed(false);
    commit(next);
    if (isFinished(next)) onFinish(reportOf(next, true));
  }

  function applyHint() {
    setAskingHint(false);
    commit({ ...stateRef.current, draft: { ...stateRef.current.draft, hint: true } });
  }

  const picked = hsvToRgb(pick);
  const last = state.draft.advanced === ROUNDS - 1;
  const nextLabel = last ? copy.viewResult : copy.next;
  const image = entity?.image ? `/img/${entity.image}-512.webp` : '';
  const controls = <ColorControls pick={pick} onChange={setPick} onCommit={() => save(stateRef.current)} hint={band} disabled={over || revealed} />;

  if (over) {
    return (
      <div className={styles.root} data-game-mode="color" data-game-ready="true" data-over="true">
        <section className={styles.final} data-part="result" data-won={beatsGoal(average, goal)}>
          <p className={styles.finalLevel}>{copy.levels[level]} · {copy.levelGoal(goal)}</p>
          <p className={styles.finalScore}>{copy.score(average)}</p>
          <h3 className={styles.roundsTitle}>{copy.roundsTitle}</h3>
          <ol className={styles.roundsList}>
            {rounds.map((item, position) => {
              const done = state.rounds[position];
              const owner = byId.get(item.part.entity);
              return (
                <li key={item.part.id} className={styles.roundRow}>
                  {done && <span className={styles.miniSwatches} aria-hidden="true">
                    <span className={styles.miniSwatch} style={{ background: rgbToHex(hsvToRgb(done.pick)) }} />
                    <span className={styles.miniSwatch} style={{ background: item.part.answer }} />
                  </span>}
                  <span>{copy.roundLine(owner?.name.es ?? item.part.entity, item.part.part, done?.score ?? 0, done?.hint ?? false)}</span>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.root} data-game-mode="color" data-game-ready="true" data-revealed={revealed}>
      <div className={styles.summary}>
        <AttemptsStatus><span>{copy.round(index + 1, ROUNDS)}</span></AttemptsStatus>
        <span className={styles.levelBadge}>{copy.levels[level]} · {copy.levelGoal(goal)}</span>
        <SurrenderButton scored onConfirm={() => surrender(state.rounds, reportOf(state, true), state.draft)} />
      </div>
      <div className={styles.layout}>
        <section className={styles.visor} data-part="visor">
          <h2 className={styles.question}>{copy.question(round.part.part, name)}</h2>
          <div className={styles.frame}>
            <ColorCanvas key={round.part.id} image={image} mask={round.part.mask} color={revealed ? null : picked} label={revealed ? copy.original(name) : copy.picture(round.part.part, name)} />
          </div>
        </section>
        <div className={styles.side}>
          {revealed ? (
            <section ref={resultRef} className={styles.result} data-part="result" aria-live="polite">
              <div className={styles.swatches}>
                <figure className={styles.swatch}>
                  <span className={styles.swatchColor} style={{ background: rgbToHex(hsvToRgb(record.pick)) }} />
                  <figcaption>{copy.yours}</figcaption>
                </figure>
                <figure className={styles.swatch}>
                  <span className={styles.swatchColor} style={{ background: round.part.answer }} />
                  <figcaption>{copy.correct}</figcaption>
                </figure>
              </div>
              {/* El puntaje como medidor que se llena (la piel lo dibuja a su manera); la fracción es un valor de ejecución. */}
              <span className={styles.meter} data-part="score-meter" data-mark={shareMarkOf(record.score)} style={{ '--score': record.score / 10 } as CSSProperties} aria-hidden="true">
                <span className={styles.meterLabel} data-part="score-meter-label">{copy.meterLabel}</span>
                <span className={styles.meterTrack} data-part="score-meter-track"><span className={styles.meterFill} data-part="score-meter-fill" /></span>
              </span>
              <p className={styles.scoreLine}>
                <span className={styles.scoreLabel}>{copy.scoreLabel}</span>
                <strong className={styles.score} data-mark={shareMarkOf(record.score)}>{copy.score(record.score)}</strong>
              </p>
              {record.hint && <p className={styles.hintNote}>{copy.hintUsed}</p>}
              {!dock && <Button onClick={goOn}>{nextLabel}</Button>}
            </section>
          ) : (
            <>
              {!dock && controls}
              <div className={styles.hintArea}>
                {hint ? (
                  <p className={styles.hintNote} role="status">{copy.hintUsed}</p>
                ) : askingHint ? (
                  <div className={styles.hintAsk} role="alertdialog" aria-label={copy.hint}>
                    <p>{copy.hintWarning}</p>
                    <div className={styles.hintButtons}>
                      <Button variant="secondary" onClick={applyHint}>{copy.hintConfirm}</Button>
                      <Button variant="ghost" onClick={() => setAskingHint(false)}>{copy.hintCancel}</Button>
                    </div>
                  </div>
                ) : (
                  <Button variant="secondary" onClick={() => setAskingHint(true)}>{copy.hintAsk}</Button>
                )}
              </div>
              {!dock && <Button className={styles.confirm} onClick={confirm}>{copy.confirm}</Button>}
            </>
          )}
        </div>
      </div>
      {revealed
        ? <DockAction label={nextLabel} onClick={goOn} />
        : <DockAction label={copy.confirm} onClick={confirm} before={<div className={styles.dockControls} data-game-mode="color" data-dock-tall="">{controls}</div>} />}
    </div>
  );
}

