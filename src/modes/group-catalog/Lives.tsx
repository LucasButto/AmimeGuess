import styles from './Lives.module.scss';

/** Los errores que quedan: el texto lo dice y las marcas lo acompañan (cada piel las dibuja con `data-part='life'`). */
export function Lives({ left, total, label }: { left: number; total: number; label: string }) {
  return (
    <span className={styles.root}>
      <span className={styles.marks} aria-hidden="true">
        {Array.from({ length: total }, (_, index) => (
          <span key={index} className={styles.mark} data-part="life" data-used={index >= left} />
        ))}
      </span>
      <span className={styles.label}>{label}</span>
    </span>
  );
}
