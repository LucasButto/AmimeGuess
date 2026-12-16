import type { GroupDifficulty } from '../group-catalog/types';

/** Configuración del motor `venn` (SPEC 3.2). */
export interface VennConfig {
  /** De la más fácil a la más difícil. */
  readonly difficulties: readonly GroupDifficulty[];
}
