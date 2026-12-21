import type { ReactElement, ReactNode } from 'react';
import styles from './FieldLabel.module.scss';

interface FieldLabelProps {
  children: ReactNode;
  /** `label` for a control that has one (give `htmlFor`), `span` for a caption of a group. */
  as?: 'label' | 'span';
  htmlFor?: string;
  className?: string;
}

/** Caption above a control that is not an Input/Select/Textarea (pickers, uploaders, time rows): the same label text as theirs. */
export function FieldLabel({ children, as: Tag = 'label', htmlFor, className }: FieldLabelProps): ReactElement {
  return <Tag className={[styles.label, className].filter(Boolean).join(' ')} {...(Tag === 'label' && htmlFor ? { htmlFor } : {})}>{children}</Tag>;
}
