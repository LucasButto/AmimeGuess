import { describe, expect, it } from 'vitest';
import { keyToPick, PICKER_KEY, pointToPick, readPicker, writePicker } from './picker';

function memory(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

describe('selector de color', () => {
  it('arranca con las barras y recuerda el elegido', () => {
    const storage = memory();
    expect(readPicker(storage)).toBe('bars');
    writePicker(storage, 'palette');
    expect(readPicker(storage)).toBe('palette');
    writePicker(storage, 'bars');
    expect(readPicker(storage)).toBe('bars');
  });

  it('con un valor raro o sin almacenamiento usa las barras', () => {
    expect(readPicker(memory({ [PICKER_KEY]: 'otro' }))).toBe('bars');
    expect(readPicker(null)).toBe('bars');
  });

  it('el cuadro va de blanco (arriba a la izquierda) a color pleno (arriba a la derecha) y negro (abajo)', () => {
    expect(pointToPick(0, 0)).toEqual({ s: 0, v: 100 });
    expect(pointToPick(1, 0)).toEqual({ s: 100, v: 100 });
    expect(pointToPick(0.5, 1)).toEqual({ s: 50, v: 0 });
  });

  it('arrastrar afuera deja el punto en el borde', () => {
    expect(pointToPick(-0.4, 1.7)).toEqual({ s: 0, v: 0 });
    expect(pointToPick(3, -1)).toEqual({ s: 100, v: 100 });
  });

  it('las flechas mueven los dos ejes sin salirse', () => {
    expect(keyToPick({ s: 50, v: 50 }, 'ArrowRight', false)).toEqual({ s: 51, v: 50 });
    expect(keyToPick({ s: 50, v: 50 }, 'ArrowUp', true)).toEqual({ s: 50, v: 60 });
    expect(keyToPick({ s: 0, v: 0 }, 'ArrowLeft', true)).toEqual({ s: 0, v: 0 });
    expect(keyToPick({ s: 50, v: 50 }, 'Tab', false)).toBeNull();
  });
});
