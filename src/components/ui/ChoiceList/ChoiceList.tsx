import type { KeyboardEvent, MouseEvent, ReactElement, ReactNode } from 'react';
import { Thumb } from '../Thumb/Thumb';
import { PriceTag } from '../PriceTag/PriceTag';
import { IconTile, type IconTileTone } from '../IconTile/IconTile';
import { ModalSectionLabel } from '../ModalSectionLabel/ModalSectionLabel';
import styles from './ChoiceList.module.scss';

/** Column of choice rows (radio-style options, menu entries, command lists). */
export function ChoiceList({ children }: { children: ReactNode }): ReactElement {
  return <div className={styles.list}>{children}</div>;
}

/** Scroll area around one or more ChoiceLists, so a dialog with many rows keeps a compact height. */
export function ChoiceScroll({ children }: { children: ReactNode }): ReactElement {
  return <div className={styles.scroll}>{children}</div>;
}

/** Labelled group of rows in a dialog (label above, rows in a tinted well). */
export function ChoiceGroup({ label, children }: { label: ReactNode; children: ReactNode }): ReactElement {
  return (
    <section className={styles.group}>
      <ModalSectionLabel>{label}</ModalSectionLabel>
      <ChoiceList>{children}</ChoiceList>
    </section>
  );
}

/** Leading photo of a row (pass as `media`); without a photo a neutral image glyph fills the box. */
export function ChoiceThumb({ src }: { src: string | null }): ReactElement {
  return <Thumb variant="choice" src={src} decorative />;
}

/** Price column of a row (pass inside `trailing`): current price, and the former price struck through when it is lower. */
export function ChoicePrice({ price, was, suffix = '' }: { price: number | null; was?: number | null; suffix?: string }): ReactElement {
  return <PriceTag variant="column" localized price={price} was={was} suffix={suffix} />;
}

interface ChoiceItemProps {
  /** Glyph shown in an `md` IconTile (same tile as the section cards). */
  icon?: ReactNode;
  /** Raw leading node (thumbnail) instead of an icon tile. */
  media?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Selected: accent border and tint. */
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  /** Badge, price, chevron or a control (Toggle). With `as="div"` clicks on it do not trigger the row. */
  trailing?: ReactNode;
  /** `div` when `trailing` holds a control: a button may not contain one. Keeps role, focus and Enter/Space. */
  as?: 'button' | 'div';
  /** Icon tile tone; defaults to accent when active, muted otherwise. */
  tone?: IconTileTone;
}

/** One row of a ChoiceList: icon tile, title, description, optional trailing node. */
export function ChoiceItem({
  icon,
  media,
  title,
  description,
  active = false,
  disabled = false,
  onClick,
  trailing,
  as = 'button',
  tone,
}: ChoiceItemProps): ReactElement {
  const classes = [styles.item, active && styles.active, disabled && styles.disabled].filter(Boolean).join(' ');
  const iconTone: IconTileTone = disabled ? 'muted' : tone ?? (active ? 'accent' : 'muted');
  const content = (
    <>
      {icon ? <IconTile tone={iconTone}>{icon}</IconTile> : media}
      <span className={styles.text}>
        <span className={styles.title}>{title}</span>
        {description && <span className={styles.desc}>{description}</span>}
      </span>
      {trailing != null && as === 'div'
        ? <span className={styles.trailing} onClick={(e: MouseEvent) => e.stopPropagation()}>{trailing}</span>
        : trailing != null && <span className={styles.trailing}>{trailing}</span>}
    </>
  );

  if (as === 'div') {
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onClick?.();
      }
    };
    return (
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        className={classes}
        onClick={disabled ? undefined : onClick}
        onKeyDown={disabled ? undefined : onKeyDown}
      >
        {content}
      </div>
    );
  }

  return (
    <button type="button" className={classes} onClick={onClick} disabled={disabled}>
      {content}
    </button>
  );
}
