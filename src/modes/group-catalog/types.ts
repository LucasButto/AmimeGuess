// El catálogo de grupos que comparten los modos de agrupar: Conexiones (`group-puzzle`), Impostor
// (`odd-one-out`) y Venn (`venn`). Nada de esto conoce una franquicia: los grupos llegan como datos
// (`FranchiseData.groups`) y las dificultades, en la configuración del modo.

/** Un grupo tal como viene en data/<franquicia>/groups.json. */
export interface CatalogGroup {
  readonly id: string;
  readonly name: string;
  /** De qué habla el grupo ("Tipo", "Evolución"): se muestra al resolverlo y evita tableros con cuatro grupos de lo mismo. */
  readonly category: string;
  /** De 1 (fácil: lo ve cualquiera) a 3 (difícil). */
  readonly level: number;
  /** TODOS los que pertenecen, no solo los que podrían salir. */
  readonly members: readonly string[];
  /** Casos discutibles: nunca aparecen junto a este grupo, ni como miembros ni como trampa. */
  readonly doubtful?: readonly string[];
  /**
   * Solo los grupos de formas: de cada integrante, la imagen de la forma que nombra el grupo (ruta dentro de `public/img`, sin
   * tamaño ni extensión). Se muestra al revelar el grupo; mientras tanto, cada uno se ve con su imagen de siempre.
   */
  readonly images?: Readonly<Record<string, string>>;
  readonly verified: boolean;
}

/** Una dificultad del modo: de qué niveles salen sus grupos. */
export interface GroupDifficulty {
  readonly levels: readonly number[];
}
