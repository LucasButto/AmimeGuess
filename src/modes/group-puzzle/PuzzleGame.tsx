'use client';

import { useCallback, useContext, useMemo } from 'react';
import { AttemptRules } from '@/components/game-shell/AttemptRules';
import { GameShell } from '@/components/game-shell/GameShell';
import type { AnswerInfo, GameSession, GameShellProps } from '@/components/game-shell/types';
import { InfoTip } from '@/components/ui/InfoTip';
import type { DailyContext } from '@/engine/daily';
import type { Entity } from '@/engine/types';
import { es } from '@/i18n/es';
import boardStyles from '../group-catalog/Board.module.scss';
import { MIN_GROUPS, type Catalog } from '../group-catalog/catalog';
import { OptionRow } from '../group-catalog/OptionRow';
import type { CatalogGroup } from '../group-catalog/types';
import { useCatalog } from '../group-catalog/useCatalog';
import { useDifficulty, useStoredOption } from '../group-catalog/useStoredOption';
import { buildBoard } from './logic';
import { PuzzleBoard } from './PuzzleBoard';
import { SIZES, type GroupPuzzleConfig, type PuzzleSize } from './types';

const copy = es.groupPuzzle;
const SIZE_OPTIONS = SIZES.map(String) as readonly `${PuzzleSize}`[];
const DEFAULT_MISTAKES = 4;

type Props = Pick<GameShellProps, 'franchise' | 'mode' | 'modes'> & {
  config: GroupPuzzleConfig;
  entities: readonly Entity[];
  groups: readonly CatalogGroup[];
};

/**
 * Conexiones: el motor `group-puzzle` montado sobre el marco común. El tamaño y la dificultad son una variante de la
 * partida (`c4d1`, `c5d3`…): cada combinación es otro reto del día y otra partida guardada. No sabe de qué franquicia es ni
 * de qué son los grupos.
 */
export function PuzzleGame({ franchise, mode, modes, config, entities, groups }: Props) {
  const rules = useContext(AttemptRules);
  const mistakes = rules?.base ?? DEFAULT_MISTAKES;
  const [sizeOption, setSize] = useStoredOption(`size:${franchise.slug}:${mode.slug}`, SIZE_OPTIONS, '4');
  const size = Number(sizeOption) as PuzzleSize;
  const [level, setLevel] = useDifficulty(franchise.slug, mode.slug, config.difficulties.length);
  const difficulty = config.difficulties[level];
  const catalogFor = useCatalog(groups, entities);
  const byId = useMemo(() => new Map(entities.map((entity) => [entity.id, entity])), [entities]);

  const poolSize = useCallback((active: readonly string[]) => catalogFor(active).usable.length, [catalogFor]);
  const yesterday = useCallback(
    (ctx: DailyContext, active: readonly string[]): AnswerInfo | null => {
      const board = buildBoard(catalogFor(active), { ...ctx, day: ctx.day - 1 }, { size, ...difficulty });
      return board ? { label: es.groupModes.names(board.groups.map((group) => group.name)) } : null;
    },
    [catalogFor, size, difficulty],
  );

  return (
    <GameShell
      franchise={franchise}
      mode={mode}
      modes={modes}
      minimumPool={MIN_GROUPS}
      poolSize={poolSize}
      yesterday={yesterday}
      // Sus cuadrados son los colores de los grupos, no aciertos y errores: se comparten tal cual.
      gridKind="colors"
      variant={`c${size}d${level + 1}`}
      help={
        <>
          <p>{copy.help.goal}</p>
          <p>{copy.help.result}</p>
          <p>{copy.help.mistakes(mistakes)}</p>
          <p>{copy.help.crossings}</p>
          <p>{copy.help.hints}</p>
          <p>{es.groupModes.levelsHelp}</p>
          <p>{es.groupModes.doubtfulHelp}</p>
        </>
      }
      beforeGame={() => (
        <section className={boardStyles.options} aria-label={es.groupModes.difficulty}>
          <div className={boardStyles.status}>
            <OptionRow
              title={es.groupModes.difficulty}
              options={config.difficulties.map((_, index) => ({ value: String(index), label: es.groupModes.levels[index] ?? String(index + 1) }))}
              selected={String(level)}
              onSelect={(value) => setLevel(Number(value))}
            />
            <InfoTip compact text={es.groupModes.levelsHelp} label={es.help.button(es.groupModes.difficulty)} hideInApp />
          </div>
          <OptionRow
            title={copy.size}
            options={SIZES.map((value) => ({ value: String(value) as `${PuzzleSize}`, label: copy.sizes[value], detail: copy.sizeDetail[value] }))}
            selected={sizeOption}
            onSelect={setSize}
          />
        </section>
      )}
    >
      {(session) => (
        <div className={boardStyles.root}>
          <PuzzleSession session={session} catalog={catalogFor(session.active)} size={size} level={level} config={config} mistakes={mistakes} byId={byId} />
        </div>
      )}
    </GameShell>
  );
}

interface SessionProps {
  session: GameSession;
  catalog: Catalog;
  size: PuzzleSize;
  level: number;
  config: GroupPuzzleConfig;
  mistakes: number;
  byId: ReadonlyMap<string, Entity>;
}

/** El reto de una combinación: arma el tablero una vez y monta el juego. */
function PuzzleSession({ session, catalog, size, level, config, mistakes, byId }: SessionProps) {
  const { franchise, mode, filterKey, day } = session;
  const difficulty = config.difficulties[level];
  const ctx = useMemo<DailyContext>(() => ({ franchise, mode, filterKey, day }), [franchise, mode, filterKey, day]);
  const board = useMemo(() => buildBoard(catalog, ctx, { size, ...difficulty }), [catalog, ctx, size, difficulty]);

  if (board === null) return <p role="status">{es.groupModes.noPuzzle}</p>;
  return <PuzzleBoard session={session} catalog={catalog} byId={byId} levelName={es.groupModes.levels[level] ?? ''} board={board} mistakesBase={mistakes} hints={difficulty.hints} />;
}
