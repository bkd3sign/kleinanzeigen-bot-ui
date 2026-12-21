'use client';

import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { SectionIcon, type SectionIconName } from './sectionIcons';
import { UiIcon } from '../UiIcon/UiIcon';
import { IconTile } from '../IconTile/IconTile';
import styles from './Section.module.scss';

/** Open/close-all command of an editor: every card follows the latest command; `seq` makes a repeat count. */
export interface SectionsCommand {
  open: boolean;
  seq: number;
}

interface SectionsControl {
  command: SectionsCommand | null;
  /** Card sections report themselves, so the toolbar can show how many there are. */
  register: () => () => void;
}

/** Provide it around uncontrolled card sections to open/close them all and count them. */
export const SectionsControlContext = createContext<SectionsControl | null>(null);

interface SectionProps {
  title: string;
  desc?: ReactNode;
  /** Icon tile left of the title (cards only; not in `nested` / `compact`). */
  icon?: SectionIconName;
  /** Summary pill right of the title; hidden on phones. */
  meta?: ReactNode;
  /** Element in the right trail (before the meta pill), e.g. a status badge; visible at every viewport. */
  trailExtra?: ReactNode;
  /** Controlled use: the caller owns the open state and handles `onToggle`. Omit it for an uncontrolled section. */
  open?: boolean;
  onToggle?: () => void;
  /** Uncontrolled start state; ignored when `open` is set. */
  defaultCollapsed?: boolean;
  /** `settings` (default): settings/account cards. `form`: editor cards (token spacing on phones, field gap, meta hides ≤767px). */
  variant?: 'settings' | 'form';
  /** Framed sub-box inside another section. */
  nested?: boolean;
  /** Section between fields of a form (use with `variant="form"`): framed by a line, tighter header, no card; ignores the open/close-all command. */
  compact?: boolean;
  /** Red card for destructive actions (the icon tile switches to the danger tone). */
  danger?: boolean;
  /** `choice`: header spacing of a ChoiceItem row (dialogs with option lists); default: the card spacing. */
  size?: 'default' | 'choice';
  children?: ReactNode;
}

/**
 * Collapsible section (accordion card): icon tile, title, description, optional meta pill and chevron.
 * The body is not focusable while folded. Cards follow `SectionsControlContext` when uncontrolled.
 */
export function Section({
  title,
  desc,
  icon,
  meta,
  trailExtra,
  open,
  onToggle,
  defaultCollapsed = false,
  variant = 'settings',
  nested = false,
  compact = false,
  danger = false,
  size = 'default',
  children,
}: SectionProps) {
  const [innerCollapsed, setCollapsed] = useState(defaultCollapsed);
  const collapsed = open === undefined ? innerCollapsed : !open;
  const bodyId = useId();
  const titleId = useId();
  const control = useContext(SectionsControlContext);
  const framed = compact || nested;
  const command = framed ? null : control?.command;
  useEffect(() => {
    if (command) setCollapsed(!command.open);
  }, [command]);
  const register = control?.register;
  useEffect(() => (framed || !register ? undefined : register()), [framed, register]);

  const isForm = variant === 'form';
  const Root = isForm ? 'div' : 'section';
  const classes = [
    styles.section,
    isForm && styles.sectionForm,
    nested && styles.sectionNested,
    compact && styles.sectionCompact,
    danger && styles.sectionDanger,
    size === 'choice' && styles.sectionChoice,
  ].filter(Boolean).join(' ');

  return (
    <Root className={classes}>
      <button
        type="button"
        className={styles.sectionHeader}
        aria-expanded={!collapsed}
        aria-controls={isForm ? bodyId : undefined}
        aria-labelledby={isForm ? undefined : titleId}
        onClick={() => (onToggle ? onToggle() : setCollapsed(!collapsed))}
      >
        <div className={styles.sectionLead}>
          {icon && !framed && (
            <IconTile tone={danger ? 'danger' : 'accent'}>
              <SectionIcon name={icon} />
            </IconTile>
          )}
          <div className={styles.sectionTitleCol}>
            {isForm ? (
              <div className={styles.sectionTitleRow}>
                <span className={styles.sectionTitle}>{title}</span>
              </div>
            ) : (
              <span id={titleId} className={styles.sectionTitle}>{title}</span>
            )}
            {desc && <span className={styles.sectionDesc}>{desc}</span>}
          </div>
        </div>
        <div className={styles.sectionTrail}>
          {trailExtra != null && trailExtra}
          {meta != null && !(isForm && meta === '') && <span className={styles.sectionMeta}>{meta}</span>}
          <span className={`${styles.sectionChevron} ${collapsed ? '' : styles.sectionChevronOpen}`}>
            <UiIcon name="caretDownWide" />
          </span>
        </div>
      </button>
      <div
        id={isForm ? bodyId : undefined}
        className={`${styles.sectionBodyWrap} ${collapsed ? styles.sectionBodyWrapCollapsed : ''}`}
        inert={isForm ? collapsed : undefined}
      >
        <div className={styles.sectionBody}>{children}</div>
      </div>
    </Root>
  );
}
