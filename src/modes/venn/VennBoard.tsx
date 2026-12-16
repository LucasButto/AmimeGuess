'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { AttemptsStatus } from '@/components/game-shell/AttemptsStatus';
import { DockActions, useDockTarget } from '@/components/game-shell/GameDock';
import { SHARE_MARKS } from '@/components/game-shell/share';
import { SurrenderButton } from '@/components/game-shell/SurrenderButton';
import type { FinishReport, GameSession } from '@/components/game-shell/types';
import { useSurrender } from '@/components/game-shell/useSurrender';
import { useSkin } from '@/components/skin/context';
import { useSound } from '@/components/skin/useSound';
import { Button } from '@/components/ui/Button';
import { useMissBuzz } from '@/components/useHaptics';
import { getLocalStorage, readState, writeState } from '@/engine/storage';
import type { Entity } from '@/engine/types';
import { es } from '@/i18n/es';
import { DeselectIcon } from '@/modes/connections/icons';
import boardStyles from '../group-catalog/Board.module.scss';
import { Lives } from '../group-catalog/Lives';
import { TileFace } from '../group-catalog/TileFace';
import gridStyles from '../group-catalog/TileGrid.module.scss';
import { checkMarks, circlesOf, correctIn, moveTile, moveToSlot, place, progressOf, readDraft, REGIONS, remove, restoreChecks, restorePlacement, swapTiles, type Placement, type VennPuzzle } from './logic';
import { CIRCLE_SHAPES, VIEWBOX } from './geometry';
import styles from './VennBoard.module.scss';
import { useSlide } from './useSlide';
import { useVennDrag, type DropTarget } from './useVennDrag';
import { ZoneTip } from './ZoneTip';

const copy = es.venn;
const ALL_REGIONS = Array.from({ length: REGIONS }, (_, region) => region);

interface VennBoardProps {
  session: GameSession;
  puzzle: VennPuzzle;
  byId: ReadonlyMap<string, Entity>;
  maxChecks: number;
  levelName: string;
}

/**
 * Una partida de Venn: se toca un elemento y después su zona, o con el mouse se lo arrastra (de la bandeja a una zona, de una
 * zona a otra, de una zona a la bandeja y dentro de la bandeja, para acomodarlos como se quiera). Al comprobar, los que están bien quedan fijos y los demás vuelven a la bandeja.
 * Con el dedo y con el teclado se juega tocando; al pasar el mouse por una zona, un cuadrito dice a qué grupos pertenece.
 */
export function VennBoard({ session, puzzle, byId, maxChecks, levelName }: VennBoardProps) {
  const { onFinish } = session;
  const { lost: surrendered, surrender } = useSurrender(session);
  const play = useSound();
  const phone = useDockTarget() !== null;
  const { root: themeRoot } = useSkin();
  const diagramRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  const total = puzzle.tiles.length;

  const [saved] = useState(() => readState(getLocalStorage(), session));
  const [checks, setChecks] = useState<readonly Placement[]>(() => restoreChecks(saved?.attempts, puzzle, maxChecks));
  const progress = useMemo(() => progressOf(checks, puzzle, maxChecks), [checks, puzzle, maxChecks]);
  const [draft] = useState(() => readDraft(saved?.draft, puzzle));
  const [placement, setPlacement] = useState<Placement>(() => restorePlacement(draft.placement, progress.fixed, puzzle));
  const [order, setOrder] = useState<readonly string[]>(draft.order);
  const [selected, setSelected] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null);
  const over = progress.over || surrendered;
  useMissBuzz(checks.length - (progress.won ? 1 : 0));

  const circleNames = useMemo(() => puzzle.circles.map((circle) => circle.name), [puzzle]);
  const nameOf = (id: string) => byId.get(id)?.name.es ?? id;
  const zoneName = (region: number) => copy.zone(circlesOf(region).map((index) => puzzle.circles[index].name));
  // Al terminar se ve la solución entera.
  const shown: Placement = over ? puzzle.solution : placement;
  const tray = order.filter((id) => shown[id] === undefined);

  const reportOf = (next: readonly Placement[], fresh: boolean): FinishReport => {
    const { won, fixed } = progressOf(next, puzzle, maxChecks);
    return {
      won,
      fresh,
      attempts: next.length,
      title: won ? copy.won : copy.lost,
      answerIsSentence: true,
      answer: { label: copy.answer(puzzle.circles.map((circle) => circle.name)) },
      summary: won ? copy.summary(levelName, next.length) : copy.lostSummary(levelName, fixed.length, total),
      grid: checkMarks(next, puzzle, SHARE_MARKS),
      shareLine: copy.shareLine(levelName, won, next.length),
    };
  };

  const [restored] = useState(() => (over ? reportOf(checks, false) : null));
  useEffect(() => {
    if (restored) onFinish(restored);
  }, [restored, onFinish]);

  function save(nextChecks: readonly Placement[], nextPlacement: Placement, nextOrder: readonly string[]) {
    const next = progressOf(nextChecks, puzzle, maxChecks);
    writeState(getLocalStorage(), session, { attempts: [...nextChecks], draft: { placement: nextPlacement, order: nextOrder }, result: next.won ? 'won' : next.over ? 'lost' : 'playing' });
  }

  function update(next: Placement, nextOrder: readonly string[] = order) {
    setPlacement(next);
    setOrder(nextOrder);
    save(checks, next, nextOrder);
  }

  // Poner uno en una zona. Si viene de la bandeja y la zona estaba ocupada, el que sale toma su lugar en la bandeja.
  function put(id: string, region: number) {
    const occupant = puzzle.tiles.find((other) => other !== id && placement[other] === region);
    update(place(placement, id, region), occupant !== undefined && placement[id] === undefined ? swapTiles(order, id, occupant) : order);
  }

  function choose(id: string) {
    if (over || progress.fixed.includes(id)) return;
    setFeedback(null);
    if (selected !== id) return setSelected(id);
    // Tocarlo dos veces lo suelta; si ya estaba ubicado, vuelve a la bandeja.
    setSelected(null);
    if (placement[id] !== undefined) update(remove(placement, id));
  }

  // Arrastrar con el mouse: donde se puede soltar, y qué pasa al hacerlo. `place` ya sabe intercambiar.
  const accepts = (id: string, target: DropTarget) => {
    if (over || progress.fixed.includes(id)) return false;
    if (target === 'tray') return placement[id] !== undefined;
    if (typeof target === 'string') return true;
    if (placement[id] === target) return false;
    const occupant = puzzle.tiles.find((other) => placement[other] === target);
    return occupant === undefined || !progress.fixed.includes(occupant);
  };
  const { dragging, over: dropOver, grab, ghostRef, consumeClick } = useVennDrag({
    enabled: !over,
    accepts,
    onDrop: (id, target) => {
      setSelected(null);
      setFeedback(null);
      if (typeof target === 'number') return put(id, target);
      // A la bandeja: queda en el lugar que se estaba viendo (o último, si estaba vacía) y sale del diagrama si estaba.
      const nextOrder = target === 'tray' ? moveTile(order, id) : moveToSlot(order, tray, id, Number(target.slice('slot:'.length)));
      update(placement[id] === undefined ? placement : remove(placement, id), nextOrder);
    },
  });
  // Arrastrando sobre la bandeja se la ve como va a quedar: los demás se corren y dejan el lugar.
  const slot = dragging && typeof dropOver === 'string' && dropOver.startsWith('slot:') ? Number(dropOver.slice('slot:'.length)) : null;
  const trayView =
    dragging && slot !== null ? moveToSlot(order, tray, dragging.id, slot).filter((id) => shown[id] === undefined || id === dragging.id) : tray;
  useSlide(trayRef, dragging?.id);
  // Mientras se arrastra: el cursor de la mano cerrada en toda la página y sin seleccionar texto.
  useEffect(() => {
    if (!dragging) return;
    document.body.classList.add(styles.grabbing);
    return () => document.body.classList.remove(styles.grabbing);
  }, [dragging]);

  function chooseZone(region: number) {
    if (over) return;
    const occupant = puzzle.tiles.find((id) => placement[id] === region);
    if (occupant !== undefined && progress.fixed.includes(occupant)) return;
    if (selected === null || selected === occupant) {
      if (occupant !== undefined) choose(occupant);
      return;
    }
    setFeedback(null);
    put(selected, region);
    setSelected(null);
  }

  function check() {
    if (over || tray.length > 0) return;
    const next = [...checks, placement];
    const state = progressOf(next, puzzle, maxChecks);
    const right = correctIn(placement, puzzle);
    const kept = restorePlacement(null, state.fixed, puzzle);
    setChecks(next);
    setSelected(null);
    setPlacement(kept);
    save(next, kept, order);
    play(state.won ? 'reveal' : 'miss');
    setFeedback(
      state.won
        ? { kind: 'good', text: copy.wonAnnouncement }
        : { kind: 'bad', text: state.over ? copy.lostAnnouncement : copy.result(right.length, total, maxChecks - next.length) },
    );
    if (state.over) onFinish(reportOf(next, true));
  }

  const ready = tray.length === 0;
  const lifted = dragging ? byId.get(dragging.id) : undefined;
  const left = maxChecks - checks.length;
  const movable = Object.keys(placement).some((id) => !progress.fixed.includes(id));
  const clear = () => {
    setSelected(null);
    update(restorePlacement(null, progress.fixed, puzzle));
  };

  return (
    // `dragstart` es el arrastre nativo de las imágenes: taparía a los eventos del puntero.
    <div className={boardStyles.root} data-game-ready="true" data-over={over} data-won={progress.won} onDragStart={(event) => event.preventDefault()}>
      <div className={boardStyles.header}>
        <p className={boardStyles.instructions}>{over ? copy.solutionTitle : copy.instructions}</p>
        {!over && (
          <AttemptsStatus>
            <div className={boardStyles.status}>
              <Lives left={left} total={maxChecks} label={copy.checks(left)} />
              <SurrenderButton
                onConfirm={() => {
                  setSelected(null);
                  setFeedback(null);
                  surrender(checks, reportOf(checks, true), { placement, order });
                }}
              />
            </div>
          </AttemptsStatus>
        )}
      </div>

      <div className={styles.stage}>
        <ul className={styles.categories} aria-label={copy.circlesLabel}>
          {puzzle.circles.map((circle, index) => (
            <li key={circle.id} className={styles.category} data-circle={index}>
              <span className={styles.letter}>{copy.letters[index]}</span>
              <span className={styles.categoryName}>{circle.name}</span>
            </li>
          ))}
        </ul>

        <div ref={diagramRef} className={styles.diagram} data-choosing={selected !== null || dragging !== null || undefined}>
          <svg className={styles.circles} viewBox={`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`} aria-hidden="true">
            {CIRCLE_SHAPES.map((shape, index) => (
              <circle key={index} className={styles.circle} data-circle={index} cx={shape.cx} cy={shape.cy} r={shape.r} />
            ))}
          </svg>
          {copy.letters.map((letter, index) => (
            <span key={letter} className={styles.corner} data-circle={index} aria-hidden="true">{letter}</span>
          ))}
          {ALL_REGIONS.map((region) => {
            const id = puzzle.tiles.find((tile) => shown[tile] === region);
            const fixed = id !== undefined && progress.fixed.includes(id);
            const zone = zoneName(region);
            // Al perder, los que no se habían ubicado bien quedan marcados en la solución.
            const state = fixed ? 'right' : over && id !== undefined ? 'wrong' : undefined;
            return (
              <button
                key={region}
                type="button"
                className={styles.zone}
                data-zone={region}
                data-filled={id !== undefined}
                data-state={state}
                data-drop={dropOver === region || undefined}
                data-lifted={(id !== undefined && dragging?.id === id) || undefined}
                aria-pressed={id !== undefined && selected === id}
                aria-label={id === undefined ? copy.zoneEmpty(zone) : `${copy.zoneWith(zone, nameOf(id))}${fixed ? `, ${copy.fixed}` : ''}`}
                disabled={over || fixed}
                onPointerDown={id !== undefined && !fixed ? grab(id, region) : undefined}
                onClick={() => !consumeClick() && chooseZone(region)}
              >
                {id !== undefined && <TileFace entity={byId.get(id)} id={id} sizes="(min-width: 48rem) 7rem, 18vw" captionOutside />}
                {id === undefined && region === 0 && <span className={styles.none}>{copy.none}</span>}
                {state === 'wrong' && <span className={gridStyles.mark} aria-hidden="true">✕</span>}
              </button>
            );
          })}
          <ZoneTip target={diagramRef} names={circleNames} outside={copy.outside} disabled={dragging !== null} />
        </div>
      </div>

      {!(over && feedback === null) && (
        <p className={boardStyles.feedback} role="status" data-kind={feedback?.kind}>
          {feedback?.text ?? (selected !== null ? copy.choosing(nameOf(selected)) : ready ? copy.trayEmpty : copy.pickFirst)}
        </p>
      )}

      {!over && !ready && (
        <div ref={trayRef} className={`${gridStyles.grid} ${styles.tray}`} role="group" aria-label={copy.tray} data-venn-tray="true">
          {trayView.map((id) => (
            <button
              key={id}
              type="button"
              className={gridStyles.tile}
              data-tile="true"
              data-tray-item={id}
              data-lifted={dragging?.id === id || undefined}
              aria-pressed={selected === id}
              onPointerDown={grab(id, 'tray')}
              onClick={() => !consumeClick() && choose(id)}
            >
              <TileFace entity={byId.get(id)} id={id} sizes="(min-width: 48rem) 7rem, 24vw" captionOutside />
            </button>
          ))}
        </div>
      )}
      {/* Con los ocho ubicados no hay bandeja: al arrastrar uno de una zona aparece este lugar para soltarlo y sacarlo. */}
      {!over && ready && dragging && (
        <p className={styles.trayDrop} data-venn-tray="true" data-drop={dropOver === 'tray' || undefined}>{copy.dropToTray}</p>
      )}
      {dragging && createPortal(
        <div ref={ghostRef} className={`${gridStyles.tile} ${styles.ghost}`} aria-hidden="true" style={{ '--ghost-w': `${dragging.width}px`, '--ghost-h': `${dragging.height}px` } as CSSProperties}>
          <TileFace entity={lifted} id={dragging.id} sizes="(min-width: 48rem) 7rem, 24vw" captionOutside />
        </div>,
        themeRoot ?? document.body,
      )}

      {!over && !phone && (
        <div className={boardStyles.tools}>
          <Button variant="ghost" disabled={!movable} onClick={clear}>{copy.clear}</Button>
          <Button disabled={!ready} onClick={check}>{copy.check}</Button>
        </div>
      )}
      {!over && (
        <DockActions
          buttons={[
            { label: copy.clear, icon: <DeselectIcon />, onClick: clear, disabled: !movable },
            { label: copy.check, onClick: check, disabled: !ready, primary: true },
          ]}
        />
      )}
    </div>
  );
}
