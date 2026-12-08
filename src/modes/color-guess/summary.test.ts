import { describe, expect, it } from 'vitest';
import { RESULT_FILL_MS, RESULT_STEP_MS } from '../stat-builder/result';
import { averageOf } from './logic';
import { SUMMARY_MS, summaryFrame } from './summary';

describe('cuenta del resultado', () => {
  const scores = [9.2, 6.35, 8.47];

  it('empieza en cero y suma una ronda por paso', () => {
    expect(summaryFrame(0, scores)).toMatchObject({ scores: [0, 0, 0], average: 0, done: false });
    expect(summaryFrame(RESULT_FILL_MS, scores).scores).toEqual([9.2, 0, 0]);
    expect(summaryFrame(RESULT_STEP_MS + RESULT_FILL_MS, scores).scores).toEqual([9.2, 6.35, 0]);
  });

  it('termina en el mismo promedio que cuenta la partida', () => {
    expect(summaryFrame(SUMMARY_MS - 1, scores).done).toBe(false);
    expect(summaryFrame(SUMMARY_MS, scores)).toMatchObject({ scores, average: averageOf(scores), done: true });
    expect(summaryFrame(Infinity, scores).average).toBe(averageOf(scores));
  });

  it('cuenta como 0 las rondas sin jugar', () => {
    expect(summaryFrame(Infinity, [9])).toMatchObject({ scores: [9, 0, 0], average: 3 });
  });
});
