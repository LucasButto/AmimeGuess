import { describe, expect, it } from 'vitest';
import { es } from './es';

const verb = (part: string) => es.colorGuess.question(part, 'Burmy').match(/^¿De qué color (es|son) /)?.[1];

describe('pregunta del modo Color', () => {
  it.each(['el cuerpo', 'la punta de la cola', 'la parte de abajo de los sombreros', 'la gelatina del cuerpo y de los brazos', 'la piel de la cara, los brazos y las piernas'])('"%s" va en singular', (part) => {
    expect(verb(part)).toBe('es');
  });

  it.each(['las hojas', 'los cachetes', 'la cara y la panza', 'el cuerpo, la cabeza y los cuernos', 'la cresta de arriba y tres triángulos'])('"%s" va en plural', (part) => {
    expect(verb(part)).toBe('son');
  });

  it('arma la pregunta entera', () => {
    expect(es.colorGuess.question('las hojas', 'Burmy')).toBe('¿De qué color son las hojas de Burmy?');
  });
});
