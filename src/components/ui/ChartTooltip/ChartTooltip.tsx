import type { HTMLAttributes, ReactElement } from 'react';
import type { ChartTip } from '@/hooks/useChartTip';
import styles from './ChartTooltip.module.scss';

interface ChartTooltipProps extends Omit<HTMLAttributes<HTMLDivElement>, 'style'> {
  tip: ChartTip;
}

/** Box of a chart point's tooltip, placed by `useChartTip`. The chart fills it with its own rows. */
export function ChartTooltip({ tip, className, children, ...rest }: ChartTooltipProps): ReactElement {
  return (
    <div {...rest} className={className ? `${styles.tooltip} ${className}` : styles.tooltip} role="status" style={tip.style} data-side={tip.side}>
      {children}
    </div>
  );
}
