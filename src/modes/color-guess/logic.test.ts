import { describe, expect, it } from 'vitest';
import type { Entity } from '@/engine/types';
import { hexToRgb, hsvToRgb, hueOf, rgbToHex } from './color';
import { advance, averageOf, beatsGoal, confirmRound, drawRounds, emptyDraft, HINT_WIDTH, hintRange, isFinished, poolOf, poolSizeOf, restoreState, ROUNDS, scoreOf, shareMarkOf, START } from './logic';
import type { ColorPart, ColorState } from './types';

const part = (index: number, entity = `e${String(index).padStart(2, '0')}`): ColorPart => ({
  id: `${entity}-cuerpo`,
  entity,
  part: 'el cuerpo',
  answer: '#f3d77b',
  mask: `/img/f/color/${entity}-cuerpo.png`,
  area: 0.5,
});
const entity = (id: string, series = ['a']): Entity => ({ id, name: { es: id }, aliases: [], series, attrs: {} });

const parts = Array.from({ length: 12 }, (_, index) => part(index));
const entities = parts.map((item, index) => entity(item.entity, index < 6 ? ['a'] : ['b']));
const ctx = (filterKey: string, day = 300) => ({ franchise: 'f', mode: 'color', filterKey, day });
const ids = (rounds: ReturnType<typeof drawRounds>) => rounds.map((round) => round.part.id);

describe('color-guess: pool y sorteo', () => {
  it('cuenta solo las partes de entidades elegibles, ordenadas por id', () => {
    expect(poolOf(parts, entities, ['a']).map((item) => item.entity)).toEqual(['e00', 'e01', 'e02', 'e03', 'e04', 'e05']);
    expect(poolOf([...parts].reverse(), entities, ['a', 'b'])).toEqual(poolOf(parts, entities, ['a', 'b']));
    expect(poolSizeOf(poolOf(parts, entities, ['b']))).toBe(6);
  });

  it('da siempre las mismas rondas para el mismo día, filtros y dificultad (vectores fijos)', () => {
    const pool = poolOf(parts, entities, ['a', 'b']);
    expect(ids(drawRounds(pool, ctx('all~d1')))).toEqual(['e03-cuerpo', 'e00-cuerpo', 'e02-cuerpo']);
    expect(ids(drawRounds(pool, ctx('all~d2')))).toEqual(['e09-cuerpo', 'e06-cuerpo', 'e10-cuerpo']);
    expect(ids(drawRounds(pool, ctx('all~d3')))).toEqual(['e11-cuerpo', 'e05-cuerpo', 'e02-cuerpo']);
    expect(drawRounds(pool, ctx('all~d1', 301)).map((round) => round.part.id)).not.toEqual(ids(drawRounds(pool, ctx('all~d1'))));
    // El orden de los datos no cambia el reto.
    expect(drawRounds([...pool].reverse(), ctx('all~d2'))).toEqual(drawRounds(pool, ctx('all~d2')));
    expect(drawRounds(pool, ctx('all~d1'))).toEqual(drawRounds(pool, ctx('all~d1')));
  });

  it('no repite personaje dentro del reto', () => {
    const doubled = [...parts, ...parts.map((item) => ({ ...item, id: `${item.entity}-pelo`, part: 'el pelo' }))];
    for (let day = 0; day < 50; day++) {
      const rounds = drawRounds(poolOf(doubled, entities, ['a', 'b']), ctx('all~d2', day));
      expect(rounds).toHaveLength(ROUNDS);
      expect(new Set(rounds.map((round) => round.part.entity)).size).toBe(ROUNDS);
    }
  });

  it('con varias partes por personaje, cada personaje tiene la misma chance y salen todas sus partes', () => {
    // e00 tiene tres partes y los demás una: no por eso sale tres veces más.
    const extra = ['pelo', 'cola'].map((name) => ({ ...part(0), id: `e00-${name}`, part: `el ${name}` }));
    const pool = poolOf([...parts, ...extra], entities, ['a', 'b']);
    expect(poolSizeOf(pool)).toBe(12);
    const appearances = new Map<string, number>();
    const partsOfE00 = new Set<string>();
    for (let day = 0; day < 1200; day++) {
      for (const round of drawRounds(pool, ctx('all~d1', day))) {
        appearances.set(round.part.entity, (appearances.get(round.part.entity) ?? 0) + 1);
        if (round.part.entity === 'e00') partsOfE00.add(round.part.id);
      }
    }
    // 1200 días × 3 rondas / 12 personajes = 300 cada uno en promedio.
    expect(appearances.get('e00')).toBeGreaterThan(240);
    expect(appearances.get('e00')).toBeLessThan(360);
    expect([...partsOfE00].sort()).toEqual(['e00-cola', 'e00-cuerpo', 'e00-pelo']);
    expect(drawRounds(pool, ctx('all~d2', 5))).toEqual(drawRounds([...pool].reverse(), ctx('all~d2', 5)));
  });

  it('con menos de 3 personajes devuelve los que hay', () => {
    expect(drawRounds(poolOf(parts.slice(0, 2), entities, ['a']), ctx('a~d1'))).toHaveLength(2);
  });
});

describe('color-guess: puntaje', () => {
  const answer = rgbToHex(hsvToRgb({ h: 47, s: 49, v: 95 }));

  it('el mismo color da 10 y los extremos opuestos dan 0', () => {
    expect(scoreOf({ h: 47, s: 49, v: 95 }, answer, 0.4, false)).toBe(10);
    expect(scoreOf({ h: 0, s: 0, v: 0 }, '#ffffff', 0.4, false)).toBe(0);
    expect(scoreOf({ h: 0, s: 0, v: 100 }, '#000000', 0.4, false)).toBe(0);
  });

  it('la ayuda resta 1 punto sin bajar de 0', () => {
    expect(scoreOf({ h: 47, s: 49, v: 95 }, answer, 0.4, true)).toBe(9);
    expect(scoreOf({ h: 0, s: 0, v: 0 }, '#ffffff', 0.4, true)).toBe(0);
    const near = scoreOf({ h: 47, s: 40, v: 90 }, answer, 0.4, false);
    expect(near).toBeGreaterThan(0);
    expect(scoreOf({ h: 47, s: 40, v: 90 }, answer, 0.4, true)).toBe(Math.round((near - 1) * 100) / 100);
  });

  it('tiene dos decimales y baja con la distancia', () => {
    const close = scoreOf({ h: 50, s: 49, v: 95 }, answer, 0.4, false);
    const far = scoreOf({ h: 90, s: 49, v: 95 }, answer, 0.4, false);
    expect(Math.round(close * 100) / 100).toBe(close);
    expect(close).toBeGreaterThan(far);
    expect(close).toBeLessThan(10);
  });

  it('8,00 en fácil es derrota y 8,01 es victoria', () => {
    expect(averageOf([8, 8, 8])).toBe(8);
    expect(beatsGoal(averageOf([8, 8, 8]), 8)).toBe(false);
    expect(averageOf([8, 8, 8.03])).toBe(8.01);
    expect(beatsGoal(averageOf([8, 8, 8.03]), 8)).toBe(true);
    expect(beatsGoal(8.5, 8.5)).toBe(false);
    expect(beatsGoal(9.01, 9)).toBe(true);
  });

  it('el promedio cuenta en 0 las rondas que faltan', () => {
    expect(averageOf([9, 9])).toBe(6);
  });

  it('comparte verde desde 8, amarillo desde 5 y rojo debajo', () => {
    expect([10, 8, 7.99, 5, 4.99, 0].map(shareMarkOf)).toEqual(['correct', 'correct', 'partial', 'partial', 'incorrect', 'incorrect']);
  });

  it('la ayuda muestra un rango de 60° que contiene el tono correcto', () => {
    const hue = hueOf(hexToRgb('#4c6da8'));
    for (const offset of [0, 0.25, 0.5, 0.999]) {
      const { start, width } = hintRange('#4c6da8', offset);
      expect(width).toBe(HINT_WIDTH);
      expect((hue - start + 360) % 360).toBeLessThanOrEqual(HINT_WIDTH);
    }
    // Cerca de 0° el rango da la vuelta.
    const { start } = hintRange('#ff0000', 0.5);
    expect(start).toBe(330);
  });
});

describe('color-guess: guardado y recarga', () => {
  const pool = poolOf(parts.map((item, index) => ({ ...item, answer: ['#f3d77b', '#4c6da8', '#cd532f'][index % 3] })), entities, ['a', 'b']);
  const rounds = drawRounds(pool, ctx('all~d2'));

  it('vuelve a la misma ronda con los controles donde estaban', () => {
    let state: ColorState = { rounds: [], draft: { ...emptyDraft(), pick: { h: 30, s: 70, v: 80 } } };
    state = advance(confirmRound(state, rounds[0], 0.4));
    state = { ...state, draft: { ...state.draft, pick: { h: 210, s: 40, v: 60 }, hint: true } };
    // Lo que se guarda es `{ attempts: rounds, draft }`, en JSON.
    const saved = JSON.parse(JSON.stringify({ attempts: state.rounds, draft: state.draft }));
    const restored = restoreState(saved, rounds, 0.4);
    expect(restored).toEqual(state);
    expect(restored.draft).toEqual({ advanced: 1, pick: { h: 210, s: 40, v: 60 }, hint: true });
  });

  it('una ronda confirmada sin pasar a la siguiente se restaura mostrando su resultado', () => {
    const state = confirmRound({ rounds: [], draft: emptyDraft() }, rounds[0], 0.4);
    const restored = restoreState(JSON.parse(JSON.stringify({ attempts: state.rounds, draft: state.draft })), rounds, 0.4);
    expect(restored.rounds).toHaveLength(1);
    expect(restored.draft.advanced).toBe(0);
    expect(restored.rounds[0].score).toBe(scoreOf(START, rounds[0].part.answer, 0.4, false));
  });

  it('descarta lo que no coincide con el sorteo y no acepta puntajes guardados', () => {
    const forged = { attempts: [{ part: rounds[0].part.id, pick: START, hint: false, score: 10 }, { part: 'otra', pick: START, hint: false, score: 10 }], draft: { advanced: 2 } };
    const restored = restoreState(forged, rounds, 0.4);
    expect(restored.rounds).toHaveLength(1);
    expect(restored.rounds[0].score).toBe(scoreOf(START, rounds[0].part.answer, 0.4, false));
    expect(restored.draft.advanced).toBe(1);
    expect(restoreState(null, rounds, 0.4)).toEqual({ rounds: [], draft: emptyDraft() });
  });

  it('termina después de pasar las 3 rondas', () => {
    let state: ColorState = { rounds: [], draft: emptyDraft() };
    for (const round of rounds) {
      expect(isFinished(state)).toBe(false);
      state = advance(confirmRound(state, round, 0.4));
    }
    expect(isFinished(state)).toBe(true);
    expect(restoreState(JSON.parse(JSON.stringify({ attempts: state.rounds, draft: state.draft })), rounds, 0.4).draft.advanced).toBe(ROUNDS);
  });
});
