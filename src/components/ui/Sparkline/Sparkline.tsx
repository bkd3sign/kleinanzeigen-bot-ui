import styles from './Sparkline.module.scss';

export type SparkTone = 'accent' | 'green' | 'blue' | 'red' | 'orange' | 'purple' | 'yellow';

const WIDTH = 100;
const HEIGHT = 32;
const PAD = 2;

/**
 * Trend line of a few values, scaled to its own range; flat for equal values, nothing for fewer than two. `area` fills under the line.
 * `domain` fixes the scale (e.g. a 1 to 5 rating), so small steps stay small instead of filling the height.
 */
export function Sparkline({ values, tone = 'accent', label, area = false, domain }: {
  values: readonly number[]; tone?: SparkTone; label: string; area?: boolean; domain?: readonly [number, number];
}) {
  if (values.length < 2) return null;
  const min = domain ? domain[0] : Math.min(...values);
  const max = domain ? domain[1] : Math.max(...values);
  const range = max - min;
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * WIDTH;
      const y = range === 0 ? HEIGHT / 2 : PAD + (1 - (v - min) / range) * (HEIGHT - 2 * PAD);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg className={`${styles.spark} ${styles[tone]}`} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={label}>
      {area && <polygon className={styles.area} points={`${points} ${WIDTH},${HEIGHT} 0,${HEIGHT}`} />}
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
