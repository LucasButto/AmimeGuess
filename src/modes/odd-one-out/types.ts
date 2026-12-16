import type { GroupDifficulty } from '../group-catalog/types';

export interface OddDifficulty extends GroupDifficulty {
  /** ¿El impostor se parece a los demás (comparte otras cosas con ellos)? */
  readonly disguised: boolean;
}

/** Configuración del motor `odd-one-out` (SPEC 3.2). */
export interface OddOneOutConfig {
  /** De la más fácil a la más difícil. */
  readonly difficulties: readonly OddDifficulty[];
}
