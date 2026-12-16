'use client';

import { useMemo } from 'react';
import type { Entity } from '@/engine/types';
import { cachedCatalogs, type Catalog } from './catalog';
import type { CatalogGroup } from './types';

/** El catálogo de cada combinación de series, armado una sola vez: lo piden el contador, "Ayer fue…" y la partida. */
export function useCatalog(groups: readonly CatalogGroup[], entities: readonly Entity[]): (active: readonly string[]) => Catalog {
  return useMemo(() => cachedCatalogs(groups, entities), [groups, entities]);
}
