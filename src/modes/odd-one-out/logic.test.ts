import { describe, expect, it } from 'vitest';
import type { Catalog, PlayGroup } from '../group-catalog/catalog';
import { isFair, progressOf, restorePicks, type Round } from './logic';

const play = (id: string, members: string[], doubtful: string[] = []): PlayGroup => ({ id, name: id, category: id, level: 1, members: new Set(members), doubtful: new Set(doubtful), available: members });
const catalogWith = (...all: PlayGroup[]): Catalog => ({ eligible: [], all, usable: all });
const tiles = ['a', 'b', 'c', 'd', 'e', 'x'];

describe('una sola lectura', () => {
  const round = play('ronda', ['a', 'b', 'c', 'd', 'e']);

  it('es justa si ningún otro grupo deja afuera a otro', () => {
    expect(isFair(tiles, 'x', catalogWith(round, play('otro', ['a', 'b', 'x'])))).toBe(true);
  });

  it('no es justa si otro grupo deja afuera a uno distinto', () => {
    expect(isFair(tiles, 'x', catalogWith(round, play('otro', ['a', 'b', 'c', 'd', 'x'])))).toBe(false);
  });

  it('un dudoso cuenta como las dos cosas', () => {
    expect(isFair(tiles, 'x', catalogWith(round, play('otro', ['a', 'b', 'c', 'x'], ['d'])))).toBe(false);
    expect(isFair(tiles, 'x', catalogWith(round, play('otro', ['a', 'b', 'c', 'd', 'x'], ['e'])))).toBe(false);
  });
});

describe('una partida', () => {
  const rounds: Round[] = Array.from({ length: 4 }, () => ({ tiles, odd: 'x', reasons: ['ronda'] }));

  it('gana al llegar al final y pierde al gastar las vidas', () => {
    expect(progressOf(['x', 'a', 'x', 'x'], rounds, 3)).toMatchObject({ hits: 3, mistakes: 1, won: true, over: true });
    expect(progressOf(['a', 'a'], rounds, 2)).toMatchObject({ won: false, over: true });
    expect(progressOf(['x'], rounds, 3)).toMatchObject({ won: false, over: false });
    // La última ronda con el último fallo es una derrota.
    expect(progressOf(['x', 'x', 'a', 'a'], rounds, 2).won).toBe(false);
  });

  it('restaura solo lo que sigue valiendo', () => {
    expect(restorePicks(['x', 'z', 'x'], rounds, 3)).toEqual(['x']);
    expect(restorePicks(['a', 'a', 'x'], rounds, 2)).toEqual(['a', 'a']);
  });
});
