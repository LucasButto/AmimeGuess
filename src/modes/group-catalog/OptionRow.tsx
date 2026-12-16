import { useId } from 'react';
import { Chip } from '@/components/ui/Chip';
import styles from './OptionRow.module.scss';

interface OptionRowProps<T extends string> {
  title: string;
  options: readonly { readonly value: T; readonly label: string; readonly detail?: string }[];
  selected: T;
  onSelect: (value: T) => void;
  /** Sin el título a la vista (se sigue leyendo): para las que van sobre el tablero, donde el contexto alcanza. */
  quiet?: boolean;
}

/** Una elección entre pocas opciones, como una fila de chips con la elegida prendida. */
export function OptionRow<T extends string>({ title, options, selected, onSelect, quiet = false }: OptionRowProps<T>) {
  const titleId = useId();
  return (
    <div className={styles.root} role="group" aria-labelledby={titleId} data-quiet={quiet || undefined}>
      <span className={styles.title} id={titleId}>{title}</span>
      <div className={styles.options}>
        {options.map(({ value, label, detail }) => (
          <Chip key={value} pressed={value === selected} onClick={() => onSelect(value)}>
            {label}
            {detail && <span className={styles.detail}>{detail}</span>}
          </Chip>
        ))}
      </div>
    </div>
  );
}
