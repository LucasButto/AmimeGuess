import { describe, expect, it } from 'vitest';
import { checkMarks, circlesOf, correctIn, moveTile, moveToSlot, place, progressOf, readDraft, remove, restoreChecks, restorePlacement, swapTiles, type VennPuzzle } from './logic';

const tiles = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const solution = Object.fromEntries(tiles.map((id, region) => [id, region]));
const puzzle: VennPuzzle = { circles: ['A', 'B', 'C'].map((name) => ({ id: name, name, category: name })), tiles, solution };
const swapped = { ...solution, a: 1, b: 0 };

describe('ubicar', () => {
  it('cada zona son los círculos de sus bits', () => {
    expect(circlesOf(0)).toEqual([]);
    expect(circlesOf(5)).toEqual([0, 2]);
    expect(circlesOf(7)).toEqual([0, 1, 2]);
  });

  it('una zona ocupada se intercambia, o devuelve al que estaba a la bandeja', () => {
    expect(place({ a: 0, b: 1 }, 'a', 1)).toEqual({ a: 1, b: 0 });
    expect(place({ b: 1 }, 'a', 1)).toEqual({ a: 1 });
    expect(remove({ a: 0, b: 1 }, 'a')).toEqual({ b: 1 });
  });
});

describe('comprobar', () => {
  it('los que están bien quedan fijos', () => {
    expect(correctIn(swapped, puzzle)).toEqual(['c', 'd', 'e', 'f', 'g', 'h']);
    expect(progressOf([swapped], puzzle, 3)).toMatchObject({ won: false, over: false });
    expect(progressOf([swapped, solution], puzzle, 3)).toMatchObject({ won: true, over: true });
    expect(progressOf([swapped, swapped, swapped], puzzle, 3)).toMatchObject({ won: false, over: true });
    expect(checkMarks([swapped], puzzle, { correct: 'o', incorrect: 'x' })).toEqual(['xxoooooo']);
  });

  it('restaura lo guardado solo si es válido y respeta los fijos', () => {
    expect(restoreChecks([swapped, { a: 9 }], puzzle, 3)).toEqual([swapped]);
    expect(restoreChecks([{ a: 0 }], puzzle, 3)).toEqual([]);
    expect(restorePlacement({ a: 2 }, ['c'], puzzle)).toEqual({ c: 2 });
    expect(restorePlacement('roto', ['c'], puzzle)).toEqual({ c: 2 });
    expect(restorePlacement({ a: 0, z: 1 }, [], puzzle)).toEqual({});
  });
});

describe('orden de la bandeja', () => {
  it('cambia dos de lugar y mete uno delante de otro o al final', () => {
    expect(swapTiles(['a', 'b', 'c'], 'a', 'c')).toEqual(['c', 'b', 'a']);
    expect(moveTile(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(moveTile(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'a', 'c']);
    expect(moveTile(['a', 'b', 'c'], 'a')).toEqual(['b', 'c', 'a']);
  });

  it('al soltar en un lugar, los demás de la bandeja se corren', () => {
    // 'x' está en el diagrama: no se ve y no cuenta como lugar.
    const order = ['a', 'x', 'b', 'c'];
    const visible = ['a', 'b', 'c'];
    expect(moveToSlot(order, visible, 'a', 1)).toEqual(['x', 'b', 'a', 'c']);
    expect(moveToSlot(order, visible, 'a', 2)).toEqual(['x', 'b', 'c', 'a']);
    expect(moveToSlot(order, visible, 'c', 0)).toEqual(['c', 'a', 'x', 'b']);
    expect(moveToSlot(order, visible, 'x', 1)).toEqual(['a', 'x', 'b', 'c']);
  });

  it('restaura el orden guardado, y lee la partida guardada antes de que hubiera orden', () => {
    const order = [...puzzle.tiles].reverse();
    const placement = { [puzzle.tiles[0]]: 3 };
    expect(readDraft({ placement, order }, puzzle)).toEqual({ placement, order });
    expect(readDraft(placement, puzzle)).toEqual({ placement, order: puzzle.tiles });
    expect(readDraft({ placement, order: order.slice(1) }, puzzle).order).toEqual(puzzle.tiles);
    expect(readDraft(undefined, puzzle).order).toEqual(puzzle.tiles);
  });
});
