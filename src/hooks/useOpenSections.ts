import { useCallback, useState } from 'react';

export interface OpenSections {
  isOpen: (key: string) => boolean;
  toggle: (key: string) => void;
  /** Replace the open set, e.g. „Alle öffnen“ (every key) or „Alle schließen“ ([]). */
  setOpen: (keys: readonly string[]) => void;
}

/** Open/closed state of a page's accordion sections (Settings, Account). */
export function useOpenSections(initial: readonly string[] = []): OpenSections {
  const [open, setOpenState] = useState<Set<string>>(() => new Set(initial));
  const toggle = useCallback((key: string) => {
    setOpenState((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const setOpen = useCallback((keys: readonly string[]) => setOpenState(new Set(keys)), []);
  const isOpen = useCallback((key: string) => open.has(key), [open]);
  return { isOpen, toggle, setOpen };
}
