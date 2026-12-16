import { describe, expect, it } from 'vitest';
import type { Catalog, PlayGroup } from '../group-catalog/catalog';
import { closest, countPartitions, hintedTiles, mistakesFor, progressOf, restoreAttempts, shareGrid, sharesOutsideBoard, type Board } from './logic';

const members = (letter: string) => [1, 2, 3, 4].map((index) => `${letter}${index}`);
const board: Board = {
  size: 4,
  groups: ['a', 'b', 'c', 'd'].map((letter, index) => ({ id: letter, name: letter, category: letter, tone: index + 1, members: members(letter) })),
  start: [1, 2, 3, 4].flatMap((index) => ['a', 'b', 'c', 'd'].map((letter) => `${letter}${index}`)),
};
const play = (id: string, list: string[]): PlayGroup => ({ id, name: id, category: id, level: 1, members: new Set(list), doubtful: new Set(), available: list });
const catalog: Catalog = { eligible: [], all: [], usable: [play('a', members('a')), play('fuera', ['a1', 'b1', 'c1', 'd1'])] };

describe('countPartitions', () => {
  it('una sola manera cuando cada uno encaja en un grupo', () => {
    expect(countPartitions([[0], [0], [1], [1]], 2, 2)).toBe(1);
  });

  it('un cruce que no se puede intercambiar sigue teniendo una solución', () => {
    expect(countPartitions([[0, 1], [0], [1], [1]], 2, 2)).toBe(1);
  });

  it('dos cruces intercambiables tienen más de una, y corta en el límite', () => {
    expect(countPartitions([[0, 1], [0], [0, 1], [1]], 2, 2)).toBe(2);
    expect(countPartitions(Array.from({ length: 8 }, () => [0, 1]), 2, 4, 5)).toBe(5);
  });
});

describe('una partida de Conexiones', () => {
  it('dice cuántos coinciden', () => {
    expect(closest(['a1', 'a2', 'a3', 'b1'], board.groups)).toMatchObject({ hits: 3, group: { id: 'a' } });
    expect(closest(['a1', 'b1', 'c1', 'd1'], board.groups).hits).toBe(1);
  });

  it('gana con todos los grupos y pierde al gastar los errores', () => {
    const win = ['a', 'b', 'c', 'd'].map(members);
    expect(progressOf(win, board, 4)).toMatchObject({ won: true, over: true, mistakes: 0 });
    const wrong = ['a1', 'b1', 'c1', 'd1'];
    expect(progressOf([wrong, wrong, wrong, wrong], board, 4)).toMatchObject({ won: false, over: true, mistakes: 4 });
    expect(mistakesFor(4, 5)).toBe(5);
  });

  it('avisa cuando comparten un grupo que no está en el tablero', () => {
    expect(sharesOutsideBoard(['a1', 'b1', 'c1', 'd1'], board, catalog)).toBe(true);
    expect(sharesOutsideBoard(members('a'), board, catalog)).toBe(false);
    expect(sharesOutsideBoard(['a1', 'a2', 'b1', 'b2'], board, catalog)).toBe(false);
  });

  it('cada pista marca a uno más de cada grupo que falta', () => {
    const solved = [board.groups[0]];
    expect([...hintedTiles(board, solved, 1)]).toEqual([['b1', 2], ['c1', 3], ['d1', 4]]);
    expect(hintedTiles(board, solved, 2).size).toBe(6);
    expect(hintedTiles(board, [], 0).size).toBe(0);
  });

  it('restaura hasta el primer envío que ya no vale', () => {
    expect(restoreAttempts([members('a'), ['a1', 'b1', 'b2', 'b3'], members('b')], board, 4)).toEqual([members('a')]);
    expect(restoreAttempts([members('a'), ['x', 'b1', 'b2', 'b3']], board, 4)).toEqual([members('a')]);
    expect(restoreAttempts(undefined, board, 4)).toEqual([]);
  });

  it('la grilla para compartir solo lleva colores', () => {
    expect(shareGrid([['b1', 'a1', 'a2', 'a3'], members('d')], board)).toEqual(['🟨🟨🟨🟩', '🟪🟪🟪🟪']);
  });
});
