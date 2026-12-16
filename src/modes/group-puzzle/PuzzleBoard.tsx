'use client';

import { useEffect, useMemo, useState } from 'react';
import { AttemptsStatus } from '@/components/game-shell/AttemptsStatus';
import { DockActions, useDockTarget } from '@/components/game-shell/GameDock';
import { SurrenderButton } from '@/components/game-shell/SurrenderButton';
import type { FinishReport, GameSession } from '@/components/game-shell/types';
import { useSurrender } from '@/components/game-shell/useSurrender';
import { useSound } from '@/components/skin/useSound';
import { Button } from '@/components/ui/Button';
import { useMissBuzz } from '@/components/useHaptics';
import { VisuallyHidden } from '@/components/VisuallyHidden';
import { getLocalStorage, readState, writeState } from '@/engine/storage';
import type { Entity } from '@/engine/types';
import { es } from '@/i18n/es';
import { DeselectIcon, ShuffleIcon } from '@/modes/connections/icons';
import { isRepeat } from '@/modes/connections/logic';
import { Band, BAND_SIZES } from '../group-catalog/Band';
import styles from '../group-catalog/Board.module.scss';
import type { Catalog } from '../group-catalog/catalog';
import { Lives } from '../group-catalog/Lives';
import { preloadImages } from '../group-catalog/preloadImages';
import { TileFace } from '../group-catalog/TileFace';
import gridStyles from '../group-catalog/TileGrid.module.scss';
import { useShuffled } from '../group-catalog/useShuffled';
import { closest, hintedTiles, mistakesFor, progressOf, restoreAttempts, shareGrid, sharesOutsideBoard, type Board } from './logic';

const copy = es.groupPuzzle;

interface PuzzleBoardProps {
  session: GameSession;
  catalog: Catalog;
  board: Board;
  byId: ReadonlyMap<string, Entity>;
  levelName: string;
  /** Errores permitidos en 4 × 4 (en 5 × 5 hay uno más). */
  mistakesBase: number;
  /** Pistas de esta dificultad. */
  hints: number;
}

/** Cuántas pistas se usaron, si lo guardado es válido. */
function hintsIn(draft: unknown, total: number): number {
  const used = typeof draft === 'object' && draft !== null && 'hints' in draft ? draft.hints : 0;
  return typeof used === 'number' && Number.isInteger(used) && used >= 0 ? Math.min(used, total) : 0;
}

/**
 * Una partida de Conexiones. El marco la vuelve a montar al cambiar de filtros, día, tamaño o dificultad, y recupera de
 * `localStorage` los envíos y las pistas usadas.
 */
export function PuzzleBoard({ session, catalog, board, byId, levelName, mistakesBase, hints }: PuzzleBoardProps) {
  const { onFinish } = session;
  const { size } = board;
  const maxMistakes = mistakesFor(mistakesBase, size);
  const { lost: surrendered, surrender } = useSurrender(session);
  const play = useSound();
  const phone = useDockTarget() !== null;

  const [saved] = useState(() => readState(getLocalStorage(), session));
  const [attempts, setAttempts] = useState(() => restoreAttempts(saved?.attempts, board, maxMistakes));
  const [hintsUsed, setHintsUsed] = useState(() => hintsIn(saved?.draft, hints));
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [feedback, setFeedback] = useState<{ kind: 'good' | 'bad' | 'note'; text: string } | null>(null);

  const progress = useMemo(() => progressOf(attempts, board, maxMistakes), [attempts, board, maxMistakes]);
  const { solved, mistakes } = progress;
  const over = progress.over || surrendered;
  useMissBuzz(mistakes);

  const remaining = useMemo(() => board.start.filter((id) => !solved.some((group) => group.members.includes(id))), [board, solved]);
  const missed = useMemo(() => board.groups.filter((group) => !solved.includes(group)), [board, solved]);
  const [shown, shuffle] = useShuffled(remaining);
  const hinted = useMemo(() => hintedTiles(board, solved, hintsUsed), [board, solved, hintsUsed]);

  const reportOf = (next: readonly (readonly string[])[], fresh: boolean): FinishReport => {
    const { won, mistakes: errors } = progressOf(next, board, maxMistakes);
    return {
      won,
      fresh,
      attempts: next.length,
      answerIsSentence: true,
      answer: { label: copy.answer(board.groups.map((group) => group.name)) },
      grid: shareGrid(next, board),
      ...(won ? { title: copy.won } : {}),
      shareLine: copy.shareLine(levelName, size, won, errors),
    };
  };

  // Una partida ya terminada al recargar: el marco muestra el resumen sin volver a sumarla.
  // Las formas que van a mostrar los grupos al revelarse, ya pedidas: el cambio de imagen no parpadea.
  useEffect(() => {
    preloadImages(board.groups.flatMap((group) => Object.values(group.images ?? {})), BAND_SIZES);
  }, [board]);

  const [restored] = useState(() => (over ? reportOf(attempts, false) : null));
  useEffect(() => {
    if (restored) onFinish(restored);
  }, [restored, onFinish]);

  const save = (nextAttempts: readonly (readonly string[])[], nextHints: number) => {
    const next = progressOf(nextAttempts, board, maxMistakes);
    writeState(getLocalStorage(), session, { attempts: [...nextAttempts], draft: { hints: nextHints }, result: next.won ? 'won' : next.over ? 'lost' : 'playing' });
  };

  function toggle(id: string) {
    if (over) return;
    setFeedback(null);
    setSelected((current) => (current.includes(id) ? current.filter((other) => other !== id) : current.length < size ? [...current, id] : current));
  }

  function submit() {
    if (over || selected.length !== size) return;
    if (isRepeat(selected, attempts)) {
      setFeedback({ kind: 'note', text: copy.repeated });
      return;
    }
    const { hits, group } = closest(selected, missed);
    const next = [...attempts, [...selected]];
    const nextProgress = progressOf(next, board, maxMistakes);
    setAttempts(next);
    save(next, hintsUsed);
    if (group !== null && hits === size) {
      play('reveal');
      setSelected([]);
      setFeedback({ kind: 'good', text: nextProgress.won ? copy.won : copy.found(group.name) });
    } else {
      play('miss');
      const outside = sharesOutsideBoard(selected, board, catalog) ? ` ${copy.outside}` : '';
      setFeedback({ kind: 'bad', text: nextProgress.over ? copy.lost : `${copy.matches(hits, size)}${outside}` });
      if (nextProgress.over) setSelected([]);
    }
    if (nextProgress.over) onFinish(reportOf(next, true));
  }

  function applyHint() {
    if (over || hintsUsed >= hints) return;
    setHintsUsed(hintsUsed + 1);
    save(attempts, hintsUsed + 1);
    setFeedback({ kind: 'note', text: copy.hintUsed });
  }

  const full = selected.length === size;
  const hintsLeft = hints - hintsUsed;

  return (
    <div className={styles.root} data-game-ready="true" data-over={over} data-won={progress.won}>
      <div className={styles.header}>
        <p className={`${styles.instructions} ${styles.wideOnly}`}>{copy.instructions(size)}</p>
        {!over && (
          <AttemptsStatus>
            <div className={styles.status}>
              <Lives left={maxMistakes - mistakes} total={maxMistakes} label={es.groupModes.lives(maxMistakes - mistakes, maxMistakes)} />
              <SurrenderButton
                onConfirm={() => {
                  setSelected([]);
                  setFeedback(null);
                  surrender(attempts, reportOf(attempts, true), { hints: hintsUsed });
                }}
              />
            </div>
          </AttemptsStatus>
        )}
      </div>

      {/* Una sola grilla: los grupos resueltos van primero, cada uno en el lugar de una fila; después las casillas que quedan o, al
          terminar, los grupos que faltaban. Así el tablero mide siempre lo mismo. */}
      <div className={gridStyles.frame} data-cols={size}>
        <div className={gridStyles.rows} role="group" aria-label={copy.gridLabel}>
          {solved.map((group) => (
            <Band key={group.id} {...group} byId={byId} />
          ))}
          {over
            ? missed.map((group) => <Band key={group.id} {...group} byId={byId} missed />)
            : shown.map((id) => {
                const tone = hinted.get(id);
                return (
                  <button key={id} type="button" className={gridStyles.tile} data-tile="true" data-hint={tone} aria-pressed={selected.includes(id)} onClick={() => toggle(id)}>
                    <TileFace entity={byId.get(id)} id={id} />
                    {tone !== undefined && (
                      <span className={`${gridStyles.mark} ${gridStyles.hint}`}>
                        <span aria-hidden="true">{tone}</span>
                        <VisuallyHidden>{copy.hintTile(tone)}</VisuallyHidden>
                      </span>
                    )}
                  </button>
                );
              })}
        </div>
      </div>

      {!(over && feedback === null) && (
        <p className={styles.feedback} role="status" data-kind={feedback?.kind}>
          {feedback?.text}
        </p>
      )}

      {!over && hints > 0 && (
        <div className={styles.tools}>
          <Button variant="ghost" disabled={hintsLeft === 0} aria-label={copy.hintLabel(hintsLeft)} onClick={applyHint}>
            {copy.hint(hintsLeft)}
          </Button>
        </div>
      )}
      {!over && !phone && (
        <div className={styles.actions}>
          <Button variant="ghost" onClick={shuffle} disabled={remaining.length < 2}>{copy.shuffle}</Button>
          <Button variant="ghost" onClick={() => setSelected([])} disabled={selected.length === 0}>{copy.clear}</Button>
          <Button onClick={submit} disabled={!full}>{copy.submitCount(selected.length, size)}</Button>
        </div>
      )}
      {!over && (
        <DockActions
          buttons={[
            { label: copy.shuffle, icon: <ShuffleIcon />, onClick: shuffle, disabled: remaining.length < 2 },
            { label: copy.clear, icon: <DeselectIcon />, onClick: () => setSelected([]), disabled: selected.length === 0 },
            { label: copy.submitCount(selected.length, size), onClick: submit, disabled: !full, primary: true },
          ]}
        />
      )}

    </div>
  );
}
