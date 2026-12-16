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
import { useDifficulty } from '../group-catalog/useStoredOption';
import { buildVenn, DEFAULT_CHECKS } from './logic';
import type { VennConfig } from './types';
import { VennBoard } from './VennBoard';

const copy = es.venn;

type Props = Pick<GameShellProps, 'franchise' | 'mode' | 'modes'> & {
  config: VennConfig;
  entities: readonly Entity[];
  groups: readonly CatalogGroup[];
};

/** Venn: el motor `venn` sobre el marco común. Cada dificultad es otro reto del día (`d1`, `d2`, `d3`). */
export function VennGame({ franchise, mode, modes, config, entities, groups }: Props) {
  const checks = useContext(AttemptRules)?.base ?? DEFAULT_CHECKS;
  const [level, setLevel] = useDifficulty(franchise.slug, mode.slug, config.difficulties.length);
  const { levels } = config.difficulties[level];
  const catalogFor = useCatalog(groups, entities);
  const byId = useMemo(() => new Map(entities.map((entity) => [entity.id, entity])), [entities]);
  const poolSize = useCallback((active: readonly string[]) => catalogFor(active).usable.length, [catalogFor]);
  const yesterday = useCallback(
    (ctx: DailyContext, active: readonly string[]): AnswerInfo | null => {
      const puzzle = buildVenn(catalogFor(active), { ...ctx, day: ctx.day - 1 }, levels);
      return puzzle ? { label: es.groupModes.names(puzzle.circles.map((circle) => circle.name)) } : null;
    },
    [catalogFor, levels],
  );

  return (
    <GameShell
      franchise={franchise}
      mode={mode}
      modes={modes}
      minimumPool={MIN_GROUPS}
      poolSize={poolSize}
      yesterday={yesterday}
      variant={`d${level + 1}`}
      help={
        <>
          <p>{copy.help.goal}</p>
          <p>{copy.help.play}</p>
          <p>{copy.help.check(checks)}</p>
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
      {(session) => <VennSession session={session} catalog={catalogFor(session.active)} levels={levels} byId={byId} maxChecks={checks} levelName={es.groupModes.levels[level] ?? ''} />}
    </GameShell>
  );
}

interface SessionProps {
  session: GameSession;
  catalog: Catalog;
  levels: readonly number[];
  byId: ReadonlyMap<string, Entity>;
  maxChecks: number;
  levelName: string;
}

function VennSession({ catalog, levels, ...rest }: SessionProps) {
  const { franchise, mode, filterKey, day } = rest.session;
  const puzzle = useMemo(() => buildVenn(catalog, { franchise, mode, filterKey, day }, levels), [catalog, levels, franchise, mode, filterKey, day]);
  if (puzzle === null) return <p role="status">{es.groupModes.noPuzzle}</p>;
  return <VennBoard {...rest} puzzle={puzzle} />;
}
