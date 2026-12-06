'use client';

import { useCallback, useRef, useState } from 'react';
import { DropdownMenu, type DropdownMenuItem } from '../DropdownMenu/DropdownMenu';
import { Button } from '../Button/Button';
import { UiIcon } from '../UiIcon/UiIcon';

/** Half the dark menu's width (236px) + 8px edge gap: keeps the centred menu inside the viewport. */
const MENU_HALF = 126;

/** ⋯ button of the dark docks (selection dock, action dock): opens the dark menu centred above it. */
export function DockMoreButton({ items, disabled = false }: { items: DropdownMenuItem[]; disabled?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ bottom: number; centerX: number } | null>(null);
  const toggle = useCallback(() => {
    const rect = ref.current?.getBoundingClientRect();
    setPos((open) => {
      if (open || !rect) return null;
      const centerX = Math.min(Math.max(rect.left + rect.width / 2, MENU_HALF), window.innerWidth - MENU_HALF);
      return { bottom: window.innerHeight - rect.top + 10, centerX };
    });
  }, []);

  return (
    <>
      <Button
        ref={ref}
        variant="darkSecondary"
        size="iconSm"
        onClick={toggle}
        disabled={disabled || items.length === 0}
        title="Weitere Aktionen"
        aria-label="Weitere Aktionen"
        aria-haspopup="menu"
        aria-expanded={!!pos}
      >
        <UiIcon name="more" size={16} />
      </Button>
      {pos && <DropdownMenu items={items} pos={pos} variant="dark" anchorRef={ref} onClose={() => setPos(null)} />}
    </>
  );
}
