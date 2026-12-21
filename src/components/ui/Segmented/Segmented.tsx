'use client';

import { useLayoutEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { useScrollFade } from '@/hooks/useScrollFade';
import styles from './Segmented.module.scss';

const PRESSED = '[aria-pressed="true"]';

function placeIndicator(track: HTMLElement, el: HTMLElement): void {
  track.style.setProperty('--seg-x', `${el.offsetLeft}px`);
  track.style.setProperty('--seg-y', `${el.offsetTop}px`);
  track.style.setProperty('--seg-w', `${el.offsetWidth}px`);
  track.style.setProperty('--seg-h', `${el.offsetHeight}px`);
}

/** Slides a pill behind the chosen segment. It starts with the first change of the choice, so the first paint
 *  (and server render) is the plain filled segment; width follows the segment, only the position moves. */
function useSlidingIndicator(trackRef: RefObject<HTMLDivElement | null>, enabled: boolean): void {
  const lastActive = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || !enabled) return;

    const pressed = track.querySelectorAll<HTMLElement>(PRESSED);
    const current = pressed.length === 1 ? pressed[0] : null;
    const previous = lastActive.current;
    lastActive.current = current;

    if (!current) {
      track.removeAttribute('data-indicator');
      return;
    }
    if (track.hasAttribute('data-indicator')) {
      placeIndicator(track, current);
    } else if (previous && previous !== current && previous.isConnected) {
      // First change: start at the old segment (no transition yet), then move to the new one.
      placeIndicator(track, previous);
      track.setAttribute('data-indicator', '');
      void track.offsetWidth;
      placeIndicator(track, current);
    }
  });

  // Fonts or the viewport can resize the segments: keep the pill under the chosen one.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || !enabled || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const el = track.querySelector<HTMLElement>(PRESSED);
      if (el && track.hasAttribute('data-indicator')) placeIndicator(track, el);
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, [trackRef, enabled]);
}

/** A track too wide for its box opens with the chosen segment centred, so a choice past the edge is not hidden.
 *  Only the track scrolls (scrollLeft), never the page or the sheet around it. */
function useChosenInView(trackRef: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const track = trackRef.current;
    const chosen = track?.querySelector<HTMLElement>(PRESSED);
    if (!track || !chosen || track.scrollWidth <= track.clientWidth) return;
    track.scrollLeft = chosen.offsetLeft + chosen.offsetWidth / 2 - track.clientWidth / 2;
  }, [trackRef]);
}

/** Round segmented control (same pill as the navigation). `size="sm"` for a secondary row; `fill` stretches the
 *  track to the full width and shares it evenly between the segments. `multi`: the segments are independent
 *  toggles (several can be pressed), so no indicator slides between them. */
export function Segmented({ label, size, fill = false, multi = false, children }: { label: string; size?: 'sm'; fill?: boolean; multi?: boolean; children: ReactNode }) {
  const trackRef = useRef<HTMLDivElement>(null);
  useSlidingIndicator(trackRef, !multi);
  useChosenInView(trackRef);
  useScrollFade(trackRef);
  const classes = [styles.track, size === 'sm' && styles.trackSm, fill && styles.trackFill, 'scrollRowX', 'scrollFadeX'].filter(Boolean).join(' ');
  return (
    <div ref={trackRef} className={classes} role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** A segment. Omit `active` for an action group (e.g. „Alle öffnen | Alle schließen“): no pressed state. */
export function SegmentButton({
  active,
  onClick,
  size,
  title,
  ariaLabel,
  disabled,
  children,
}: {
  active?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  size?: 'sm';
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      className={`${styles.segment} ${size === 'sm' ? styles.segmentSm : ''} ${active ? styles.active : ''}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Thin vertical line between two action segments. */
export function SegmentDivider() {
  return <span className={styles.divider} aria-hidden="true" />;
}

/** Separate segmented pills in one row, the first at the left and the last at the right edge; on phones one under the other. */
export function SegmentedRow({ children }: { children: ReactNode }) {
  return <div className={styles.row}>{children}</div>;
}
