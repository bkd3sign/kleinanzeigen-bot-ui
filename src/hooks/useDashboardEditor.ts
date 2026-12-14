'use client';

import { useCallback, useState } from 'react';
import { DEFAULT_LAYOUT } from '@/lib/dashboard/widget-meta';
import { layoutsEqual } from '@/lib/dashboard/layout';
import type { Layout } from '@/lib/dashboard/widget-types';
import { useDashboardLayout } from './useDashboardLayout';

export interface DashboardEditor {
  /** The draft while editing, else the stored arrangement */
  layout: Layout;
  isLoading: boolean;
  /** Widget families the user has not seen yet; „Fertig“ marks them seen */
  unseen: string[];
  /** Loading failed: editing would overwrite the stored arrangement with the defaults */
  isError: boolean;
  editing: boolean;
  /** The draft differs from the stored arrangement */
  dirty: boolean;
  /** The draft is on its way to the server */
  isSaving: boolean;
  /** Start editing on a copy of the stored arrangement */
  start: () => void;
  /** Change the draft; nothing is stored before `finish` */
  change: (next: Layout) => void;
  /** Store the draft in one save and leave edit mode; a failed save keeps the draft open */
  finish: () => void;
  /** Store the standard arrangement at once and leave edit mode; a failed save keeps the draft open */
  resetToDefault: () => void;
}

/** Edit mode of the dashboard: every change goes into a draft, „Fertig“ stores it. */
export function useDashboardEditor(): DashboardEditor {
  const { layout: stored, unseen, isLoading, isError, isSaving, save } = useDashboardLayout();
  const [draft, setDraft] = useState<Layout | null>(null);

  const start = useCallback(() => setDraft(stored), [stored]);
  const change = useCallback((next: Layout) => setDraft(next), []);
  // A change made while the save was on its way keeps edit mode open with that newer draft
  const finish = useCallback(() => {
    if (draft) save(draft, () => setDraft((current) => (current === draft ? null : current)), unseen.length > 0);
  }, [draft, save, unseen]);
  // The reset applies at once: the draft shows the standard arrangement immediately, the save
  // stores it and ends edit mode — the user sees the restored board without a second click.
  const resetToDefault = useCallback(() => {
    setDraft(DEFAULT_LAYOUT);
    save(DEFAULT_LAYOUT, () => setDraft((current) => (current === DEFAULT_LAYOUT ? null : current)), unseen.length > 0);
  }, [save, unseen]);

  return {
    layout: draft ?? stored,
    isLoading,
    unseen,
    isError,
    editing: draft !== null,
    dirty: draft !== null && !layoutsEqual(draft, stored),
    isSaving,
    start,
    change,
    finish,
    resetToDefault,
  };
}
