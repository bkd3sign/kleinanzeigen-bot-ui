'use client';

import {
  useEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
  type ReactElement,
  type MouseEvent,
  type CSSProperties,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useSwipeDownClose } from '@/hooks/useSwipeDownClose';
import { useExitPresence } from '@/hooks/useExitPresence';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import styles from './Modal.module.scss';
import { CloseButton } from '../CloseButton/CloseButton';
import { IconTile, type IconTileTone } from '../IconTile/IconTile';
import { Button } from '../Button/Button';
import { UiIcon } from '../UiIcon/UiIcon';
import { Input } from '../Input/Input';
import { ChartLegend } from '../ChartLegend/ChartLegend';

/** Same breakpoint as the /ads filter sheet. */
const PHONE_SHEET_QUERY = '(max-width: 560px)';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Body; a dialog that says everything in its header (title, description) passes none and has no body. */
  children?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  maxWidth?: number;
  /** Fills the whole screen on phones (camera); desktop keeps the normal dialog. */
  fullScreenMobile?: boolean;
  /** Moves the focus to the first control on open; false leaves it where it was (an automatic open). */
  autoFocus?: boolean;
  /** Replaces the title row (the dialog keeps `title` as its accessible name and brings its own close button). */
  header?: ReactNode;
  /** Glyph in an IconTile before the title in the default header row. */
  icon?: ReactNode;
  /** Colour of the icon tile; `danger` for destructive confirmations. */
  iconTone?: IconTileTone;
  /** Muted line under the title in the default header row. */
  description?: ReactNode;
  /** Edge-to-edge body and a larger radius, for dialogs that lay out their own sections. On phones (≤560px) it is an
      iOS bottom sheet like the /ads filter: grabber, rounded top, swipe down on the header closes it. */
  sheet?: boolean;
  /** `window`: fixed tall window (embedded views such as the login browser); `fullscreen`: the whole viewport, no margin or
      radius (log viewer). Both give the body a tight padding and lay it out as a column the caller's content fills. */
  size?: 'window' | 'fullscreen';
  /** Controls in the default header row, left of the close button. */
  actions?: ReactNode;
  /** Leaves the close button out of the default header row (the caller offers its own way out). */
  hideClose?: boolean;
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
  maxWidth,
  fullScreenMobile = false,
  autoFocus = true,
  header,
  icon,
  iconTone,
  description,
  sheet = false,
  size,
  actions,
  hideClose = false,
}: ModalProps): ReactElement | null {
  const contentRef = useRef<HTMLDivElement>(null);
  const presence = useExitPresence(open);
  const swipe = useSwipeDownClose(contentRef, onClose);
  const isPhoneSheet = sheet && typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(PHONE_SHEET_QUERY).matches;
  const previousFocusRef = useRef<HTMLElement | null>(null);
  // Callers pass inline arrows: reading the latest one through a ref keeps the focus effect below from re-running
  // (and stealing focus back to the first button) on every render of the caller.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Handle Escape key
  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') onCloseRef.current();
  }, []);

  // A modal opened over another one must not give the page its scroll back when it closes
  useBodyScrollLock(open);

  // Focus trap
  useEffect(() => {
    if (!open) return;

    // A swipe-close leaves an inline offset on the sheet; reopening during the exit must start from rest.
    if (contentRef.current) {
      contentRef.current.style.transform = '';
      contentRef.current.style.transition = '';
    }
    previousFocusRef.current = document.activeElement as HTMLElement;
    document.addEventListener('keydown', handleKeyDown);

    // Focus the close button on open
    if (autoFocus) {
      contentRef.current
        ?.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
        ?.focus();
    }

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, autoFocus, handleKeyDown]);

  useFocusTrap(contentRef, open);

  function handleOverlayClick(e: MouseEvent): void {
    if (e.target === e.currentTarget) onClose();
  }

  if (!presence.render) return null;

  const contentClasses = [
    styles.content,
    wide && styles.contentWide,
    sheet && styles.contentSheet,
    fullScreenMobile && styles.contentFullMobile,
    maxWidth && styles.contentMaxWidth,
    size === 'window' && styles.contentWindow,
    size === 'fullscreen' && styles.contentFullscreen,
  ]
    .filter(Boolean)
    .join(' ');

  return createPortal(
    <div
      className={[sheet ? `${styles.modal} ${styles.modalSheet}` : styles.modal, presence.closing && styles.closing].filter(Boolean).join(' ')}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      aria-hidden={presence.closing || undefined}
    >
      <div className={sheet ? `${styles.overlay} ${styles.overlaySheet}` : styles.overlay} onClick={handleOverlayClick} />
      <div
        ref={contentRef}
        className={contentClasses}
        style={maxWidth ? { '--modal-custom-width': `${maxWidth}px` } as React.CSSProperties : undefined}
        onAnimationEnd={presence.onAnimationEnd}
      >
        {sheet && (
          <div className={styles.grabberArea} {...(isPhoneSheet ? swipe : {})} aria-hidden="true">
            <div className={styles.grabber} />
          </div>
        )}
        {sheet && header ? <div className={styles.dragArea} {...(isPhoneSheet ? swipe : {})}>{header}</div> : header ?? (
          <div className={styles.header}>
            {icon && <IconTile tone={iconTone}>{icon}</IconTile>}
            <div className={styles.headerText}>
              <h2 className={styles.title}>{title}</h2>
              {description && <p className={styles.description}>{description}</p>}
            </div>
            {actions && <div className={styles.headerActions}>{actions}</div>}
            {!hideClose && <CloseButton onClick={onClose} />}
          </div>
        )}
        {children != null && children !== false && <div className={[sheet ? styles.bodySheet : styles.body, size && styles.bodyFill].filter(Boolean).join(' ')}>{children}</div>}
        {footer && <div className={sheet ? styles.footerSheet : styles.footer}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Body paragraph of a dialog (same text as the confirmation message); `muted` for a small source note. */
export function ModalText({ children, muted = false }: { children: ReactNode; muted?: boolean }): ReactElement {
  return <p className={muted ? `${styles.confirmMessage} ${styles.messageMuted}` : styles.confirmMessage}>{children}</p>;
}

/** One step: a glyph for the tile, the text, `emphasis` tints the row (the step that finishes the job). */
export interface ModalStep { text: string; icon: ReactNode; emphasis?: boolean }

/** Numbered steps in a dialog body: a row card each, tile left, „Schritt N“ above the text. */
export function ModalSteps({ steps }: { steps: ModalStep[] }): ReactElement {
  return (
    <ol className={styles.steps}>
      {steps.map((step, i) => (
        <li key={step.text} className={step.emphasis ? `${styles.step} ${styles.stepEmphasis}` : styles.step}>
          <IconTile tone={step.emphasis ? 'accent' : 'muted'}>{step.icon}</IconTile>
          <div className={styles.stepText}>
            <span className={styles.stepTitle}>Schritt {i + 1}</span>
            {step.text}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Vertical stack of fields and groups in a dialog body. */
export function ModalStack({ children }: { children: ReactNode }): ReactElement {
  return <div className={styles.stack}>{children}</div>;
}

/** Item list of a dialog (e.g. the ads a step concerns): tinted rows, use `ModalListItem` inside. */
export function ModalList({ children }: { children: ReactNode }): ReactElement {
  return <ul className={styles.list}>{children}</ul>;
}

/** One row: title, an optional muted line below it, an optional value on the right (e.g. a price).
 *  `plain` drops the tile and the bold title: a sentence, not an item row. */
export function ModalListItem({ title, text, value, plain }: { title: ReactNode; text?: ReactNode; value?: ReactNode; plain?: boolean }): ReactElement {
  if (plain) return <li className={styles.listItemPlain}>{title}</li>;
  return (
    <li className={styles.listItem}>
      <span className={styles.listItemMain}>
        <span className={styles.listItemTitle}>{title}</span>
        {text && <span className={styles.listItemText}>{text}</span>}
      </span>
      {value && <span className={styles.listItemValue}>{value}</span>}
    </li>
  );
}

export type ModalMeterTone = 'green' | 'yellow' | 'orange' | 'red' | 'accent' | 'free';

/** One part of a split bar: its size in the bar's unit (e.g. ads), its colour and its legend text. */
export interface ModalMeterSegment { value: number; tone: ModalMeterTone; legend: string }

const METER_TONE: Record<ModalMeterTone, string> = {
  green: styles.meterGreen,
  yellow: styles.meterYellow,
  orange: styles.meterOrange,
  red: styles.meterRed,
  accent: styles.meterAccent,
  free: styles.meterFree,
};

/** Split bar of a dialog (e.g. quota: used / this run / free after): head line, toned segments in one unit, legend with dots. Empty segments are left out. */
export function ModalMeter({ title, value, segments }: { title: ReactNode; value: ReactNode; segments: ModalMeterSegment[] }): ReactElement {
  const shown = segments.filter((s) => s.value > 0);
  return (
    <div className={styles.meter}>
      <div className={styles.meterHead}>
        <span>{title}</span>
        <b className={styles.meterValue}>{value}</b>
      </div>
      <div className={styles.meterSplit} role="img" aria-label={shown.map((s) => s.legend).join(', ')}>
        {shown.map((s) => (
          <span key={s.legend} className={`${styles.meterSegment} ${METER_TONE[s.tone]}`} style={{ '--seg-flex': s.value } as CSSProperties} />
        ))}
      </div>
      <ChartLegend layout="row" items={shown.map((s) => ({ key: s.legend, label: s.legend, tone: METER_TONE[s.tone] }))} />
    </div>
  );
}

/** A way out of a confirmation that goes elsewhere: the dialog closes as "cancelled" and the browser follows `href`. */
export interface ConfirmExtra {
  text: string;
  href: string;
  /** Own button in the footer instead of a link under the text. */
  button?: boolean;
  /** A third answer instead of a link: the dialog closes as "cancelled" after calling this (the caller tells the cases apart). */
  onSelect?: () => void;
}

// A link to the page that is open already must not reload it.
function followLink(href: string): void {
  if (new URL(href, window.location.href).href !== window.location.href) window.location.assign(href);
}

/** `dangerSolid` for every destructive answer (delete, discard, cancel a job); `accent` otherwise. */
type ConfirmVariant = 'accent' | 'dangerSolid';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  bullets?: string[];
  confirmVariant: ConfirmVariant;
  extras: ConfirmExtra[];
  /** Header line under the title; defaults to a general line about the kind of step. */
  description?: string;
  /** The confirm button stays disabled until this exact text is typed into the field under the message. */
  phrase?: string;
  onDone: (confirmed: boolean) => void;
}

const TRASH_ICON = <UiIcon name="trashLid" size={null} />;

const QUESTION_ICON = <UiIcon name="helpCircle" size={null} />;

// „…“ quotes in a message are shown bold
function withBoldQuotes(text: string): ReactNode {
  return text.split(/(\u201E[^\u201C"]+[\u201C"])/).map((part, i) => (part.startsWith('\u201E') ? <b key={i}>{part}</b> : part));
}

/** The confirmation is a regular Modal: icon, title and a general line about the kind of step in the header,
    the caller's message (with the item it names), bullets and links in the body, footer buttons. */
function ConfirmDialog({ title, message, confirmText, cancelText, bullets, confirmVariant, extras, description, phrase, onDone }: ConfirmDialogProps): ReactElement {
  const [typed, setTyped] = useState('');
  const locked = phrase !== undefined && typed !== phrase;
  const leave = (link: ConfirmExtra) => {
    if (link.onSelect) link.onSelect();
    else followLink(link.href);
    onDone(false);
  };
  const links = extras.filter((x) => !x.button);
  const danger = confirmVariant === 'dangerSolid';
  return (
    <Modal
      open
      onClose={() => onDone(false)}
      title={title}
      icon={danger ? TRASH_ICON : QUESTION_ICON}
      iconTone={danger ? 'danger' : 'accent'}
      description={description ?? (danger ? 'Dieser Schritt lässt sich nicht rückgängig machen.' : 'Bitte bestätige diesen Schritt.')}
      autoFocus={false}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={() => onDone(false)}>{cancelText}</Button>
          {extras.filter((x) => x.button).map((link) => (
            <Button key={link.href + link.text} variant="secondary" size="sm" onClick={() => leave(link)}>{link.text}</Button>
          ))}
          {/* Focus on the confirm action, the expected answer; with a phrase the field gets it */}
          <Button variant={danger ? 'dangerSolid' : 'primary'} size="sm" autoFocus={phrase === undefined} disabled={locked} onClick={() => onDone(true)}>
            {confirmText}
          </Button>
        </>
      }
    >
      <ModalStack>
        <ModalText>{withBoldQuotes(message)}</ModalText>
        {bullets && bullets.length > 0 && (
          <ModalList>
            {bullets.map((bullet) => {
              // „Titel – Grund“ items are ad rows (tinted tiles); plain sentences stay simple list text
              const [head, ...rest] = bullet.split(' – ');
              if (!rest.length) {
                return (
                  <ModalListItem key={bullet} title={bullet} plain />
                );
              }
              return <ModalListItem key={bullet} title={head} text={rest.join(' – ')} />;
            })}
          </ModalList>
        )}

        {links.length > 0 && (
          <div className={styles.confirmLinks}>
            {links.map((link) => (
              <Button key={link.href + link.text} variant="secondary" size="sm" onClick={() => leave(link)}>
                {link.text.replace(/\s*→$/, '')}
                <UiIcon name="chevronRight" size="xs-minus" />
              </Button>
            ))}
          </div>
        )}
        {/* The caller's message names the phrase to type; the field carries only an accessible name */}
        {phrase !== undefined && (
          <Input
            aria-label="Bestätigung"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !locked) onDone(true); }}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            flush
          />
        )}
      </ModalStack>
    </Modal>
  );
}

/** Mount a ConfirmDialog in its own root and resolve with the answer. */
function mountConfirm(props: Omit<ConfirmDialogProps, 'onDone'>): Promise<boolean> {
  return new Promise((resolve) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let settled = false;

    function onDone(result: boolean): void {
      if (settled) return;
      settled = true;
      resolve(result);
      // Unmount after the current event, never inside React's own handler
      setTimeout(() => {
        root.unmount();
        container.remove();
      }, 0);
    }

    flushSync(() => {
      root.render(<ConfirmDialog {...props} onDone={onDone} />);
    });
  });
}

/**
 * Show a confirmation dialog imperatively.
 * Returns a promise that resolves to true (confirm) or false (cancel).
 */
export function showConfirm(
  title: string,
  message: string,
  confirmText = 'Bestätigen',
  cancelText = 'Abbrechen',
  bullets?: string[],
  confirmVariant: ConfirmVariant = 'accent',
  extra: ConfirmExtra | ConfirmExtra[] = [],
  description?: string,
): Promise<boolean> {
  return mountConfirm({ title, message, confirmText, cancelText, bullets, confirmVariant, extras: [extra].flat(), description });
}

/** Destructive confirmation that only unlocks once the user typed `phrase` exactly (`message` names it); resolves true on confirm. */
export function showTypedConfirm({ title, message, phrase, confirmText, bullets }: { title: string; message: string; phrase: string; confirmText: string; bullets?: string[] }): Promise<boolean> {
  return mountConfirm({ title, message, bullets, confirmText, cancelText: 'Abbrechen', confirmVariant: 'dangerSolid', extras: [], phrase });
}
