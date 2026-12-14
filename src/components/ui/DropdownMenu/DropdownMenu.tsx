'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Checkbox } from '../Checkbox/Checkbox';
import styles from './DropdownMenu.module.scss';

/** Non-interactive group label above a block of entries. */
export interface DropdownMenuHeadingItem {
  label: React.ReactNode;
  separator?: boolean;
  heading: true;
}

export interface DropdownMenuCheckboxItem {
  label: React.ReactNode;
  checked: boolean;
  /** A checked box the guard does not allow to uncheck (rendered disabled). */
  disabled?: boolean;
  onToggle: () => void;
  /** Checkbox entries keep the menu open so several columns can be toggled in one go. */
  keepOpen: true;
}

export type DropdownMenuItem = DropdownMenuActionItem | DropdownMenuCheckboxItem | DropdownMenuHeadingItem;

interface DropdownMenuActionItem {
  label: React.ReactNode;
  icon?: React.ReactNode;
  onClick: () => void;
  danger?: boolean; // red text — destructive action
  active?: boolean; // chosen entry of a choice menu (tinted)
  separator?: boolean; // render a separator line before this item
}

interface DropdownMenuProps {
  items: DropdownMenuItem[];
  /** Anchored by its right edge, or centred on `centerX` (then `right` is ignored). */
  pos: { top?: number; bottom?: number; right?: number; centerX?: number; maxHeight?: number };
  onClose: () => void;
  /** The button that opens the menu: its clicks are left to its own toggle instead of counting as outside, and a scroll
      closes the menu only when it moves this button. */
  anchorRef?: React.RefObject<HTMLElement | null>;
  /** `dark`: dark look of the selection dock (dark in both themes). */
  variant?: 'default' | 'dark';
}

const px = (n: number | undefined) => (n === undefined ? undefined : `${n}px`);

/** Distance a menu keeps from the edges of the visible area and from its trigger when it flips. */
const VIEW_GAP = 8;

/** How far the trigger may shift before a scroll counts as leaving the menu behind. */
const ANCHOR_MOVE_TOLERANCE = 2;

/** The visible area a menu may use: the visual viewport (keyboard, zoom) above the phone tab bar, minus a small gap. */
function menuBounds(): { top: number; bottom: number; left: number; right: number } {
  const vv = window.visualViewport;
  const left = (vv?.offsetLeft ?? 0) + VIEW_GAP;
  const top = (vv?.offsetTop ?? 0) + VIEW_GAP;
  const right = (vv ? vv.offsetLeft + vv.width : window.innerWidth) - VIEW_GAP;
  let bottom = (vv ? vv.offsetTop + vv.height : window.innerHeight) - VIEW_GAP;
  const bar = document.querySelector('[data-app-tabbar]')?.getBoundingClientRect();
  if (bar && bar.height > 0) bottom = Math.min(bottom, bar.top - VIEW_GAP);
  return { top, bottom, left, right };
}

export function DropdownMenu({ items, pos, onClose, variant = 'default', anchorRef }: DropdownMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  // Close on outside click (the anchor button toggles itself)
  useEffect(() => {
    const close = (e: MouseEvent) => {
      const target = e.target as Node;
      if (anchorRef?.current?.contains(target)) return;
      if (menuRef.current && !menuRef.current.contains(target)) {
        onClose();
      }
    };
    document.addEventListener('click', close, true);
    return () => document.removeEventListener('click', close, true);
  }, [onClose, anchorRef]);

  // Close on scroll: the menu is anchored to its trigger's screen position (position: fixed), so a scroll that moves
  // the trigger leaves it stranded. A scroll that leaves the trigger in place (a sticky column, a late event from the
  // scroll that brought the trigger into view) keeps it open. Without a trigger every scroll closes it.
  // Captured once per placement: callers pass a new onClose on every render, which re-runs the listener effect below.
  const anchorStart = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    anchorStart.current = anchorRef?.current?.getBoundingClientRect() ?? null;
  }, [anchorRef, pos.top, pos.bottom, pos.right, pos.centerX]);
  useEffect(() => {
    const onScroll = (e: Event) => {
      // The menu's own inner scroll (tall menu with maxHeight) is not a page scroll
      if (menuRef.current?.contains(e.target as Node)) return;
      const start = anchorStart.current;
      const now = anchorRef?.current?.getBoundingClientRect();
      if (start && now && Math.abs(now.left - start.left) <= ANCHOR_MOVE_TOLERANCE && Math.abs(now.top - start.top) <= ANCHOR_MOVE_TOLERANCE) return;
      onClose();
    };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, [onClose, anchorRef]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Never cut off: after the caller's placement, shift the menu into the visible area. A menu that does not fit below
  // its trigger opens above it when there is more room there; one taller than the view scrolls.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    el.style.setProperty('--menu-dx', '0px');
    el.style.setProperty('--menu-dy', '0px');
    el.style.maxHeight = '';
    el.style.overflowY = '';
    const view = menuBounds();
    // The enter animation starts a few px higher: measure the resting position
    el.style.animation = 'none';
    const r = el.getBoundingClientRect();
    el.style.animation = '';

    let dx = 0;
    if (r.right > view.right) dx = view.right - r.right;
    if (r.left + dx < view.left) dx = view.left - r.left;

    const room = view.bottom - view.top;
    const height = Math.min(r.height, room);
    if (height < r.height) {
      el.style.maxHeight = `${height}px`;
      el.style.overflowY = 'auto';
    }
    let top = r.top;
    if (top + height > view.bottom) {
      const anchor = anchorRef?.current?.getBoundingClientRect();
      const above = anchor ? anchor.top - VIEW_GAP - height : -Infinity;
      top = above >= view.top ? above : view.bottom - height;
    }
    if (top < view.top) top = view.top;

    el.style.setProperty('--menu-dx', `${dx}px`);
    el.style.setProperty('--menu-dy', `${top - r.top}px`);
  }, [pos.top, pos.bottom, pos.right, pos.centerX, pos.maxHeight, items.length, anchorRef]);

  return createPortal(
    <div
      ref={menuRef}
      className={[styles.menu, variant === 'dark' && styles.menuDark, pos.centerX != null && styles.menuCentered, pos.maxHeight && styles.menuScroll].filter(Boolean).join(' ')}
      style={{
        '--menu-top': px(pos.top),
        '--menu-bottom': px(pos.bottom),
        '--menu-right': px(pos.right),
        '--menu-left': px(pos.centerX),
        '--menu-max-height': px(pos.maxHeight),
      } as React.CSSProperties}
    >
      {items.map((item, i) => (
        <div key={i}>
          {'separator' in item && item.separator && <div className={styles.separator} />}
          {'heading' in item ? (
            <div className={styles.itemHeading}>{item.label}</div>
          ) : 'onToggle' in item ? (
            <MenuItem className={styles.itemCheck} icon={<Checkbox label={<span className="srOnly">{item.label}</span>} checked={item.checked} disabled={item.disabled} onChange={item.onToggle} />} active={item.checked} disabled={item.disabled} onClick={(e) => { e.stopPropagation(); item.onToggle(); }}>
              {item.label}
            </MenuItem>
          ) : (
            <MenuItem icon={item.icon} danger={item.danger} active={item.active} onClick={(e) => { e.stopPropagation(); onClose(); item.onClick(); }}>
              {item.label}
            </MenuItem>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}

interface MenuItemProps {
  icon?: React.ReactNode;
  children: React.ReactNode;
  /** Right end of the row (e.g. a count). */
  trailing?: React.ReactNode;
  /** Chosen entry of a selection list (tinted, aria-pressed). */
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

/** One menu row: the look of every dropdown entry, also used for in-panel selection lists (filter status). */
export function MenuItem({ icon, children, trailing, active, danger, disabled, className, onClick }: MenuItemProps) {
  const classes = [styles.item, danger && styles.itemDanger, active && styles.itemActive, className].filter(Boolean).join(' ');
  return (
    <button type="button" className={classes} disabled={disabled} aria-pressed={active === undefined ? undefined : active} onClick={onClick}>
      {icon}
      <span className={styles.itemLabel}>{children}</span>
      {trailing}
    </button>
  );
}
