import type { GroupDifficulty } from '../group-catalog/types';

/** Los lados de tablero posibles: 4 × 4 (grupos de 4) y 5 × 5 (grupos de 5). */
export const SIZES = [4, 5] as const;
export type PuzzleSize = (typeof SIZES)[number];

export interface PuzzleDifficulty extends GroupDifficulty {
  /** ¿Puede un elemento encajar en dos grupos del tablero? Aun así, el tablero tiene una sola solución. */
  readonly crossings: boolean;
  /** Pistas disponibles: cada una marca un elemento de cada grupo que falta. */
  readonly hints: number;
}

/** Configuración del motor `group-puzzle` (SPEC 3.2). */
export interface GroupPuzzleConfig {
  /** De la más fácil a la más difícil. */
  readonly difficulties: readonly PuzzleDifficulty[];
}
