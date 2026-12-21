'use client';

import { useRef, useState } from 'react';
import { Button } from '../Button/Button';
import { DropdownMenu, type DropdownMenuItem } from '../DropdownMenu/DropdownMenu';
import { TableActions } from '../DataTable/DataTable';
import { UiIcon } from '../UiIcon/UiIcon';

/** The „⋮“ button of a table row with its action menu (portal, fixed position, closes on outside click). */
export function RowMenu({ items, loading = false, label = 'Aktionen' }: { items: DropdownMenuItem[]; loading?: boolean; label?: string }) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  return (
    <TableActions>
      <Button
        ref={buttonRef}
        variant="ghost"
        size="iconSm"
        loading={loading}
        onClick={(e) => {
          e.stopPropagation();
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setPos(pos ? null : { top: rect.bottom + 4, right: window.innerWidth - rect.right });
        }}
        aria-label={label}
        title={label}
      >
        <UiIcon name="more" />
      </Button>
      {pos && <DropdownMenu items={items} pos={pos} anchorRef={buttonRef} onClose={() => setPos(null)} />}
    </TableActions>
  );
}
