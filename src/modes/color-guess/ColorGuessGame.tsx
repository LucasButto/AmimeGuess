'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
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
import { Switch } from '@/components/ui/Switch';
import { useSound } from '@/components/skin/useSound';
import { useHaptics } from '@/components/useHaptics';
import { getLocalStorage, readState, STORAGE_PREFIX, writeState } from '@/engine/storage';
import type { Entity } from '@/engine/types';
import { es } from '@/i18n/es';
import { ColorControls } from './ColorControls';
import { ColorPalette } from './ColorPalette';
import { ColorStage } from './ColorStage';
import { ColorSummary } from './ColorSummary';
import { hsvToRgb, rgbToHex } from './color';
import { advance, averageOf, beatsGoal, confirmRound, DEFAULT_LEVEL, drawRounds, hintRange, imageOf, isFinished, LEVELS, poolOf, poolSizeOf, restoreState, ROUNDS, shareMarkOf, type DrawnRound } from './logic';
import { readPicker, writePicker, type Picker } from './picker';
import { usePractice } from './practice';
import { ScoreMeter, Swatch } from './ResultParts';
import { SUMMARY_READ_MS } from './summary';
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
      {(session) => <ColorGuessSession session={session} config={config} level={level} entities={entities} parts={parts} pool={poolOf(parts, entities, session.active)} />}
    </GameShell>
  );
}

const ignoreFinish = () => undefined;

function ColorGuessSession({ session, config, level, entities, parts, pool }: { session: GameSession; config: ColorGuessConfig; level: number; entities: readonly Entity[]; parts: readonly ColorPart[]; pool: readonly ColorPart[] }) {
  const rounds = useMemo(() => drawRounds(pool, session), [pool, session]);
  const practice = usePractice(entities, parts);
  const practiceSession = useMemo(() => ({ ...session, filterKey: `~practice`, onFinish: ignoreFinish }), [session]);
  if (practice) return <ColorGuessBoard key={practice.key} practice session={practiceSession} config={config} level={level} entities={entities} rounds={practice.rounds} />;
  if (rounds.length < ROUNDS) return <p role="status">{copy.noRounds}</p>;
  return <ColorGuessBoard session={session} config={config} level={level} entities={entities} rounds={rounds} />;
}

export function ColorGuessBoard({ session, config, level, entities, rounds, practice = false }: { session: GameSession; config: ColorGuessConfig; level: number; entities: readonly Entity[]; rounds: readonly DrawnRound[]; practice?: boolean }) {
  const goal = config.goals[level];
  const levelName = copy.levels[level];
  const byId = useMemo(() => new Map(entities.map((entity) => [entity.id, entity])), [entities]);
  const [state, setState] = useState<ColorState>(() => restoreState(practice ? null : readState(getLocalStorage(), session), rounds, config.scale));
  const stateRef = useRef(state);
  const { lost, surrender } = useSurrender(session);
  const play = useSound();
  const buzz = useHaptics();
  const dock = useDockTarget();
  const [askingHint, setAskingHint] = useState(false);
  const [picker, setPicker] = useState<Picker>(() => readPicker(getLocalStorage()));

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
        // El resultado se ve en la pantalla del juego, con el puntaje que cuenta: el marco no baja la página y en el
        // teléfono espera antes de abrir su hoja.
        keepScroll: true,
        sheetDelayMs: SUMMARY_READ_MS,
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
      if (practice) return;
      const result = isFinished(next) ? (beatsGoal(averageOf(next.rounds.map((item) => item.score)), goal) ? 'won' : 'lost') : 'playing';
      writeState(getLocalStorage(), session, { attempts: [...next.rounds], draft: next.draft, result });
    },
    [session, goal, practice],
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

  function choosePicker(next: Picker) {
    setPicker(next);
    writePicker(getLocalStorage(), next);
  }

  const picked = hsvToRgb(pick);
  const last = state.draft.advanced === ROUNDS - 1;
  const nextLabel = last ? copy.viewResult : copy.next;
  const image = imageOf(round.part, entity);
  const palette = picker === 'palette';
  const Controls = palette ? ColorPalette : ColorControls;
  const controls = <Controls pick={pick} onChange={setPick} onCommit={() => save(stateRef.current)} hint={band} disabled={over || revealed} />;

  if (over) {
    return (
      <div className={styles.root} data-game-mode="color" data-game-ready="true" data-over="true">
        <ColorSummary rounds={rounds} records={state.rounds} byId={byId} levelName={levelName} goal={goal} animate={restored === null} />
      </div>
    );
  }

  return (
    <div className={styles.root} data-game-mode="color" data-game-ready="true" data-revealed={revealed}>
      <div className={styles.summary}>
        <AttemptsStatus><span>{copy.round(index + 1, ROUNDS)}</span></AttemptsStatus>
        <span className={styles.levelBadge}>{copy.levels[level]} · {copy.levelGoal(goal)}</span>
        {!practice && <SurrenderButton scored onConfirm={() => surrender(state.rounds, reportOf(state, true), state.draft)} />}
      </div>
      <div className={styles.layout}>
        <section className={styles.visor} data-part="visor">
          <h2 className={styles.question}>{copy.question(round.part.part, name)}</h2>
          <ColorStage key={round.part.id} image={image} mask={round.part.mask} color={revealed ? hsvToRgb(record.pick) : picked} revealed={revealed} animate={justConfirmed} label={revealed ? copy.compare(name) : copy.picture(round.part.part, name)} />
        </section>
        <div className={styles.side}>
          {revealed ? (
            <section ref={resultRef} className={styles.result} data-part="result" aria-live="polite">
              {/* En el mismo orden que los lados de la imagen: el correcto a la izquierda y el elegido a la derecha. */}
              <div className={styles.swatches}>
                <Swatch color={round.part.answer} label={copy.correct} />
                <Swatch color={rgbToHex(hsvToRgb(record.pick))} label={copy.yours} />
              </div>
              <ScoreMeter score={record.score} />
              <p className={styles.scoreLine}>
                <span className={styles.scoreLabel}>{copy.scoreLabel}</span>
                <strong className={styles.score} data-mark={shareMarkOf(record.score)}>{copy.score(record.score)}</strong>
              </p>
              {record.hint && <p className={styles.hintNote}>{copy.hintUsed}</p>}
              {!dock && <Button onClick={goOn}>{nextLabel}</Button>}
            </section>
          ) : (
            <>
              <div className={styles.pickerSwitch}>
                <Switch label={copy.paletteSwitch} checked={palette} onChange={(on) => choosePicker(on ? 'palette' : 'bars')} />
              </div>
              {!dock && controls}
              <div className={styles.hintArea} data-asking={askingHint || hint || undefined}>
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
        : <DockAction label={copy.confirm} onClick={confirm} before={<div className={styles.dockControls} data-game-mode="color" data-dock-tall={palette ? 'xl' : ''}>{controls}</div>} />}
    </div>
  );
}

