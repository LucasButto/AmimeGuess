import { describe, expect, it } from 'vitest';
import { softBreak } from './TileFace';

const SHY = '\u00AD';

describe('softBreak', () => {
  it('no toca los nombres cortos, con espacio ni con guion', () => {
    expect(softBreak('Pikachu')).toBe('Pikachu');
    expect(softBreak('Mime Jr.')).toBe('Mime Jr.');
    expect(softBreak('Kommo-o Compuesto')).toBe('Kommo-o Compuesto');
  });

  it('parte los largos cerca de la mitad, entre una vocal y una consonante', () => {
    expect(softBreak('Hitmonchan')).toBe(`Hitmo${SHY}nchan`);
    expect(softBreak('Togedemaru')).toBe(`Toge${SHY}demaru`);
  });

  it('un guion suave y ningún otro cambio: sin él, es el mismo nombre', () => {
    for (const name of ['Brambleghast', 'Ferropaladín', 'Crabominable', 'Electrofuria', 'Squawkabilly']) {
      expect(softBreak(name).replace(SHY, '')).toBe(name);
      expect(softBreak(name).split(SHY)).toHaveLength(2);
    }
  });
});
