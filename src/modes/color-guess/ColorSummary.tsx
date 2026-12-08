'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { VisuallyHidden } from '@/components/VisuallyHidden';
import type { Entity } from '@/engine/types';
import { es } from '@/i18n/es';
import { hexToRgb, hsvToRgb, rgbToHex } from './color';
import { ColorCanvas } from './ColorCanvas';
import styles from './ColorGuessGame.module.scss';
import { CompareBar } from './ColorStage';
import { clampSplit, MIDDLE } from './compare';
import { averageOf, beatsGoal, imageOf, type DrawnRound } from './logic';
import { ScoreMeter, Swatch } from './ResultParts';
import { SUMMARY_MS, summaryFrame } from './summary';
import type { RoundRecord } from './types';

const copy = es.colorGuess;

interface ColorSummaryProps {
  rounds: readonly DrawnRound[];
  /** Las rondas jugadas; al rendirse pueden faltar las últimas. */
  records: readonly RoundRecord[];
  byId: ReadonlyMap<string, Entity>;
  levelName: string;
  goal: number;
  /** La partida terminó recién: el puntaje cuenta. Al recargar una terminada aparece ya sumado. */
  animate: boolean;
}

/**
 * El resultado de las 3 rondas: el promedio, que cuenta como el de Estadísticas, y una tarjeta por ronda con el personaje
 * partido al medio (a la izquierda su color y a la derecha el elegido).
 */
export function ColorSummary({ rounds, records, byId, levelName, goal, animate }: ColorSummaryProps) {
  const scores = useMemo(() => records.map((record) => record.score), [records]);
  const average = averageOf(scores);
  const won = beatsGoal(average, goal);
  const [elapsed, setElapsed] = useState(animate ? 0 : Infinity);
  const frame = summaryFrame(elapsed, scores);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!animate) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // La pantalla queda arriba de todo, para ver juntos el puntaje y las tres rondas.
    root.current?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    let request = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const next = reduced ? Infinity : now - start;
      setElapsed(next);
      if (next < SUMMARY_MS) request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [animate]);

  return (
    <section ref={root} className={styles.final} data-part="result" data-won={won} data-done={frame.done || undefined}>
      <div className={styles.total} data-part="total">
        <p className={styles.totalLevel}>{levelName} · {copy.levelGoal(goal)}</p>
        <p className={styles.totalScore} data-part="total-score">
          {/* La coma va aparte: en las letras de ancho fijo la piel le saca el hueco. */}
          <strong aria-hidden="true">{copy.scoreNumber(frame.average).split(/(,)/).map((piece) => (piece === ',' ? <span key={piece} data-part="decimal-mark">{piece}</span> : piece))}</strong>
          <span aria-hidden="true">{copy.outOf}</span>
          <VisuallyHidden>{copy.score(average)}</VisuallyHidden>
        </p>
        <ScoreMeter score={frame.average} goal={goal} live />
        <p className={styles.verdict} data-part="verdict" role="status">{frame.done ? <span>{won ? copy.won : copy.lost}</span> : null}</p>
      </div>
      <ol className={styles.cards} aria-label={copy.roundsTitle}>
        {rounds.map((round, position) => (
          <RoundCard key={round.part.id} number={position + 1} round={round} record={records[position]} owner={byId.get(round.part.entity)} score={frame.scores[position]} />
        ))}
      </ol>
    </section>
  );
}

function RoundCard({ number, round, record, owner, score }: { number: number; round: DrawnRound; record: RoundRecord | undefined; owner: Entity | undefined; score: number }) {
  // El corte va por la mitad de la parte pintada, así se ven los dos colores aunque esté de un solo lado.
  const [middle, setMiddle] = useState(MIDDLE);
  // Donde la haya dejado quien juega; hasta que la mueva, en la mitad de la parte.
  const [moved, setMoved] = useState<number | null>(null);
  const split = moved ?? middle;
  const name = owner?.name.es ?? round.part.entity;
  const picked = record ? hsvToRgb(record.pick) : null;
  return (
    <li className={styles.card} data-part="card">
      <div className={styles.cardHead}>
        <span className={styles.cardRound} data-part="card-round">{copy.roundLabel(number)}</span>
        <p className={styles.cardName}>{name}</p>
      </div>
      <div className={styles.cardPicture} data-part="card-picture">
        <ColorCanvas image={imageOf(round.part, owner)} mask={round.part.mask} color={picked ?? hexToRgb(round.part.answer)} split={picked ? split : 1} onReady={setMiddle} label={picked ? copy.compare(name) : copy.original(name)} />
        {/* La comparadora de cada ronda, en chico y sin rótulos: las muestras de abajo ya dicen cuál es cada lado. */}
        {picked && <CompareBar split={split} onMove={(next) => setMoved(clampSplit(next))} tags={false} />}
      </div>
      {/* En el mismo orden que los lados de la imagen: el correcto a la izquierda y el elegido a la derecha. */}
      <div className={styles.swatches}>
        <Swatch color={round.part.answer} label={copy.correct} />
        <Swatch color={picked ? rgbToHex(picked) : undefined} label={picked ? copy.yours : copy.unplayed} />
      </div>
      <div className={styles.cardScore}>
        <ScoreMeter score={score} live />
        <strong>{copy.scoreNumber(score)}</strong>
        {record?.hint && <small>{copy.withHint}</small>}
      </div>
    </li>
  );
}
