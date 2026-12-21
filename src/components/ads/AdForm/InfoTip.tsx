'use client';

import { useState, useRef, useCallback, useEffect, useId, useLayoutEffect, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Badge, UiIcon } from '@/components/ui';
import { adjustBubble } from '@/lib/tooltip-position';
import styles from './AdForm.module.scss';

/**
 * Small (i) info icon with portal-based tooltip on hover/click.
 * Uses position: fixed via portal to avoid overflow clipping and z-index issues.
 * Clamps to viewport edges so text is never cut off on mobile.
 * Outside a label (or in a label without a field) it is a focusable button (accessible name `label`) whose open bubble
 * describes it. In a field's label it stays out of the tab order and out of the field's accessible name; its text is
 * rendered visually hidden outside the label and referenced by the field's `aria-describedby` instead.
 */
export function InfoTip({ text, label = 'Hinweis' }: { text: string; label?: string }) {
  const [show, setShow] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; below?: boolean } | null>(null);
  const [inLabel, setInLabel] = useState(false);
  const iconRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const tipId = useId();
  const helpId = useId();

  useLayoutEffect(() => {
    const field = iconRef.current?.closest('label')?.control ?? null;
    setInLabel(field != null);
    if (!field) return;
    const ids = (field.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    field.setAttribute('aria-describedby', [...ids.filter((id) => id !== helpId), helpId].join(' '));
    return () => {
      const rest = (field.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id && id !== helpId);
      if (rest.length > 0) field.setAttribute('aria-describedby', rest.join(' '));
      else field.removeAttribute('aria-describedby');
    };
  }, [helpId]);

  // The bubble is clamped once per measured position; re-clamping its own result never converges where nothing moves.
  const clamped = useRef(false);

  const updatePos = useCallback(() => {
    if (!iconRef.current) return;
    const rect = iconRef.current.getBoundingClientRect();
    clamped.current = false;
    setPos({
      top: rect.top - 6,
      left: rect.left + rect.width / 2,
    });
  }, []);

  // Clamp tooltip to viewport after render
  useEffect(() => {
    if (!show || !tipRef.current || !pos || clamped.current) return;
    clamped.current = true;
    const tipRect = tipRef.current.getBoundingClientRect();
    const iconRect = iconRef.current?.getBoundingClientRect() ?? tipRect;
    const { dx, below } = adjustBubble(tipRect, iconRect, { width: window.innerWidth, height: window.innerHeight });
    if (dx !== 0 || below) {
      setPos(prev => prev ? { top: below ? iconRect.bottom + 6 : prev.top, left: prev.left + dx, below } : prev);
    }
  }, [show, pos]);

  const open = () => { updatePos(); setShow(true); };
  const close = () => setShow(false);
  // A pointer press focuses the trigger too; only keyboard focus opens, so a tap or click keeps toggling once.
  const pointerFocus = useRef(false);

  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'Escape') {
      if (!show) return;
      e.stopPropagation();
      close();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      show ? close() : open();
    }
  };

  const focusable = !inLabel;
  return (
    <span
      ref={iconRef}
      className={styles.infoTip}
      role={focusable ? 'button' : undefined}
      tabIndex={focusable ? 0 : undefined}
      aria-label={focusable ? label : undefined}
      aria-describedby={focusable && show ? tipId : undefined}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); show ? close() : open(); }}
      onMouseEnter={open}
      onMouseLeave={close}
      onPointerDown={() => { pointerFocus.current = true; }}
      onFocus={() => { if (!pointerFocus.current) open(); pointerFocus.current = false; }}
      onBlur={() => { pointerFocus.current = false; close(); }}
      onKeyDown={onKeyDown}
    >
      <UiIcon name="info" size="xs" />
      {show && pos && createPortal(
        <span
          ref={tipRef}
          id={tipId}
          role="tooltip"
          className={`tooltipBubble ${styles.infoTipText}`}
          data-below={pos.below || undefined}
          style={{ '--tip-top': `${pos.top}px`, '--tip-left': `${pos.left}px` } as React.CSSProperties}
        >
          {text}
        </span>,
        document.body,
      )}
      {inLabel && createPortal(<span id={helpId} className="srOnly">{text}</span>, document.body)}
    </span>
  );
}

/**
 * Small badge shown next to field labels when the field is locked by a template.
 */
export function LockedBadge() {
  return (
    <Badge variant="warning">
      <UiIcon name="lock" size="2xs" />
      gesperrt
    </Badge>
  );
}

/**
 * Helper to wrap a label with a LockedBadge if locked.
 */
export function withLocked(label: ReactNode, locked?: boolean): ReactNode {
  if (!locked) return label;
  return <>{label} <LockedBadge /></>;
}
