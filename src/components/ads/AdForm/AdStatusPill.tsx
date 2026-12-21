'use client';

import { useCallback, useRef, useState } from 'react';
import { Button, DropdownMenu, UiIcon, type DropdownMenuItem } from '@/components/ui';
import styles from './AdForm.module.scss';

/**
 * „Anzeige aktiv“ as the editor's status pill: dot + state + chevron, a menu to switch between
 * „Aktiv im Bot“ and „Pausiert“ (inactive ads are skipped by the bot). Same field as the former toggle.
 */
export function AdStatusPill({ active, onChange }: { active: boolean; onChange: (active: boolean) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const toggle = useCallback(() => {
    const rect = ref.current?.getBoundingClientRect();
    setPos((open) => (open || !rect ? null : { top: rect.bottom + 6, right: window.innerWidth - rect.right }));
  }, []);

  const dot = (on: boolean) => <span className={`${styles.statusDot} ${on ? styles.statusDotOn : styles.statusDotOff}`} aria-hidden="true" />;
  const items: DropdownMenuItem[] = [
    { label: <>Aktiv im Bot{active && <span className="srOnly"> (gewählt)</span>}</>, icon: dot(true), onClick: () => onChange(true) },
    { label: <>Pausiert{!active && <span className="srOnly"> (gewählt)</span>}</>, icon: dot(false), onClick: () => onChange(false) },
  ];

  return (
    <>
      <Button
        ref={ref}
        size="sm"
        variant={active ? 'success' : 'default'}
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={!!pos}
        title={active ? 'Der Bot veröffentlicht und verlängert diese Anzeige' : 'Der Bot überspringt diese Anzeige'}
      >
        {dot(active)}
        <span>{active ? 'Aktiv im Bot' : 'Pausiert'}</span>
        <UiIcon name="caretDown" size="xs-minus" />
      </Button>
      {pos && <DropdownMenu items={items} pos={pos} anchorRef={ref} onClose={() => setPos(null)} />}
    </>
  );
}
