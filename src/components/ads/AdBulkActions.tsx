'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createPortal } from 'react-dom';
import { api } from '@/lib/api/client';
import { useDeleteAdByFile } from '@/hooks/useAds';
import { useAdStats } from '@/hooks/useAdStats';
import { useUnsupportedCommandGuard } from '@/lib/bot/outdated-guard';
import { Button, DockDivider, DockMoreButton, showConfirm, UiIcon, useToast } from '@/components/ui';
import type { DropdownMenuItem } from '@/components/ui';
import { confirmDeleteLiveAds, confirmExtendFees, confirmOutdatedRun, confirmRemoveAds } from '@/lib/ads/confirmations';
import { isLiveDeletable } from '@/lib/ads/status';
import { usePublishWithQuota, reportPublishOutcome } from '@/hooks/usePublishWithQuota';
import { mergeOutcomes } from '@/lib/publish-toast';
import type { PublishOutcome } from '@/lib/ads/quota-publish';
import { encodeAdFilePath } from '@/lib/ads/paths';
import { selectedFirstOrder } from '@/lib/ads/quota-view';
import { bulkEligibleIds } from '@/lib/ads/bulk-menu';
import { AdMenuIcon, AD_MENU_ICONS } from './adMenuIcons';
import { AdBulkEditModal } from './AdBulkEditModal';
import type { AdListItem } from '@/types/ad';
import styles from './AdBulkActions.module.scss';

interface AdBulkActionsProps {
  selectedFiles: Set<string>;
  ads: AdListItem[];
  /** Ad files in the order the list shows them (filter, search and sort applied): „N veröffentlichen“ takes the selected drafts first, then this order. */
  order: string[];
  onClear: () => void;
  /** Every ad the list shows is selected (the toggle then reads „Alle abwählen“). */
  allSelected: boolean;
  onSelectAll: () => void;
}

export function AdBulkActions({ selectedFiles, ads, order, onClear, allSelected, onSelectAll }: AdBulkActionsProps) {
  const deleteAd = useDeleteAdByFile();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const publishWithQuota = usePublishWithQuota();
  const [editModalOpen, setEditModalOpen] = useState(false);
  // Publish/update check the ads against the catalog before the job starts: spinner from the click, no double start.
  const [running, setRunning] = useState<'publish' | 'update' | null>(null);
  const withRunning = useCallback(async (kind: 'publish' | 'update', run: () => Promise<void>) => {
    setRunning(kind);
    try { await run(); } finally { setRunning(null); }
  }, []);

  // Local active/inactive override — survives query refetches and filter changes.
  // Key: file path, Value: active state after a bulk operation.
  const [knownStatus, setKnownStatus] = useState<Map<string, boolean>>(new Map());

  // Reset overrides whenever the selection changes (new selection = fresh slate).
  const selectedFilesKey = useMemo(() => [...selectedFiles].sort().join('|'), [selectedFiles]);
  useEffect(() => { setKnownStatus(new Map()); }, [selectedFilesKey]);

  // Map selected file paths to ad objects
  const selectedAds = ads.filter((a) => selectedFiles.has(a.file));
  const publishedAds = selectedAds.filter((a) => !!a.id);
  const draftAds = selectedAds.filter((a) => !a.id);
  const draftFiles = draftAds.map((a) => a.file);

  // Derive active/inactive from server data, but prefer local overrides.
  const activeFiles = useMemo(
    () =>
      [...selectedFiles].filter((f) => {
        if (knownStatus.has(f)) return knownStatus.get(f);
        const ad = ads.find((a) => a.file === f);
        return ad ? ad.active !== false : true;
      }),
    [selectedFiles, knownStatus, ads],
  );
  const inactiveFiles = useMemo(
    () => [...selectedFiles].filter((f) => !activeFiles.includes(f)),
    [selectedFiles, activeFiles],
  );
  const handleBulkPublish = useCallback(async () => {
    const outcomes: PublishOutcome[] = [];
    // Each run: the outdated-ads confirmation first, then the quota dialog (inside publishWithQuota).
    const run = async (ads: string) => {
      try {
        outcomes.push(await publishWithQuota({ ads, body: { ads }, order: selectedFirstOrder(draftFiles, order) }));
      } catch (err) {
        toast('error', err instanceof Error ? err.message : 'Fehler beim Veröffentlichen');
      }
    };
    if (draftAds.length > 0) {
      const ok = await showConfirm(
        'Alle neuen Anzeigen veröffentlichen',
        `Wichtig: Die Auswahl enthält ${draftAds.length} Entwurf${draftAds.length > 1 ? 'e' : ''} ohne Kleinanzeigen-ID. Alle neuen Anzeigen in deinem Workspace werden veröffentlicht – nicht nur die Auswahl.`,
        'Alle neuen veröffentlichen',
        'Abbrechen',
      );
      if (!ok) return;
      if (!(await confirmOutdatedRun('publish', 'new'))) return;
      await run('new');
    }
    const ids = publishedAds.map((a) => String(a.id)).join(',');
    if (publishedAds.length > 0 && (await confirmOutdatedRun('publish', ids))) await run(ids);
    const real = outcomes.filter((o) => o.status === 'started' || o.status === 'queued');
    if (real.length > 0) reportPublishOutcome(toast, mergeOutcomes(real), 'Veröffentlichung gestartet');
    if (outcomes.some((o) => o.status === 'cancelled' || o.status === 'draft')) toast('info', 'Veröffentlichung abgebrochen');
    if (outcomes.some((o) => o.status === 'started')) queryClient.invalidateQueries({ queryKey: ['jobs'] });
  }, [draftAds, draftFiles, publishedAds, toast, queryClient, publishWithQuota, order]);

  const handleBulkUpdate = useCallback(async () => {
    if (publishedAds.length === 0) {
      toast('error', 'Keine veröffentlichten Anzeigen in der Auswahl');
      return;
    }
    const ids = publishedAds.map((a) => String(a.id)).join(',');
    if (!(await confirmOutdatedRun('update', ids))) return;
    try {
      await api.post('/api/bot/update', { ads: ids });
      toast('success', 'Aktualisierung gestartet');
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Fehler beim Aktualisieren');
    }
  }, [publishedAds, toast, queryClient]);

  const handleBulkToggleActive = useCallback(async () => {
    // Majority wins: bring all selected to the majority's state.
    // All-active is the exception — it toggles to inactive (no minority to align).
    // Tie goes to inactive (deactivate).
    const goActive = activeFiles.length > 0
      ? inactiveFiles.length > 0 && activeFiles.length > inactiveFiles.length
      : true;
    const toDeactivate = goActive ? [] : activeFiles;
    const toActivate = goActive ? inactiveFiles : [];
    try {
      await Promise.all([
        ...toDeactivate.map((f) =>
          api.put(`/api/ads/by-file/${encodeAdFilePath(f)}`, { active: false }),
        ),
        ...toActivate.map((f) =>
          api.put(`/api/ads/by-file/${encodeAdFilePath(f)}`, { active: true }),
        ),
      ]);
      setKnownStatus((prev) => {
        const m = new Map(prev);
        toDeactivate.forEach((f) => m.set(f, false));
        toActivate.forEach((f) => m.set(f, true));
        return m;
      });
      queryClient.setQueryData<{ ads: AdListItem[]; total: number }>(['ads'], (old) => {
        if (!old) return old;
        const deactivateSet = new Set(toDeactivate);
        const activateSet = new Set(toActivate);
        return {
          ...old,
          ads: old.ads.map((ad) => {
            if (deactivateSet.has(ad.file)) return { ...ad, active: false };
            if (activateSet.has(ad.file)) return { ...ad, active: true };
            return ad;
          }),
        };
      });
      queryClient.invalidateQueries({ queryKey: ['ads'] });
      const msg = toDeactivate.length > 0
        ? `${toDeactivate.length} Anzeige${toDeactivate.length > 1 ? 'n' : ''} deaktiviert`
        : `${toActivate.length} Anzeige${toActivate.length > 1 ? 'n' : ''} aktiviert`;
      toast('success', msg);
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Fehler beim Aktivieren/Deaktivieren');
    }
  }, [activeFiles, inactiveFiles, queryClient, toast]);

  const handleBulkDelete = useCallback(async () => {
    const ok = await confirmRemoveAds(selectedFiles.size);
    if (!ok) return;
    const files = Array.from(selectedFiles);
    await Promise.all(files.map((file) => deleteAd.mutateAsync(file)));
    onClear();
  }, [selectedFiles, deleteAd, onClear]);

  // Extend / reserve / release: the existing endpoints with the eligible IDs of the selection (same rules as the ⋮ menu).
  const { data: statsData } = useAdStats();
  const guard = useUnsupportedCommandGuard();
  const { extendIds, reserveIds, releaseIds } = bulkEligibleIds(selectedAds, statsData);
  const liveDeletable = selectedAds.filter(isLiveDeletable);

  const handleBulkExtend = useCallback(async () => {
    const options = await confirmExtendFees('extend', { ads: extendIds.join(',') });
    if (!options) return;
    try {
      await api.post('/api/bot/extend', options);
      toast('success', 'Verlängerung gestartet');
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Fehler beim Verlängern');
    }
  }, [extendIds, toast, queryClient]);

  const handleBulkReserve = useCallback(async () => {
    if (!(await guard('reserve', 'Reservieren'))) return;
    try {
      await api.post('/api/bot/reserve', { ads: reserveIds.join(',') });
      toast('success', 'Reservierung gestartet');
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Fehler beim Reservieren');
    }
  }, [reserveIds, guard, toast, queryClient]);

  const handleBulkRelease = useCallback(async () => {
    if (!(await guard('activate', 'Reservierung aufheben'))) return;
    try {
      await api.post('/api/bot/activate', { ads: releaseIds.join(',') });
      toast('success', 'Reservierung wird aufgehoben');
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Fehler beim Aufheben der Reservierung');
    }
  }, [releaseIds, guard, toast, queryClient]);

  // One after another: each duplicate writes a new ad folder, parallel writes could pick the same name
  const handleBulkDuplicate = useCallback(async () => {
    toast('info', `${selectedAds.length} Anzeige${selectedAds.length > 1 ? 'n werden' : ' wird'} dupliziert …`);
    let failed = 0;
    for (const ad of selectedAds) {
      try {
        await api.post(`/api/ads/duplicate/${encodeAdFilePath(ad.file)}`);
      } catch {
        failed += 1;
      }
    }
    queryClient.invalidateQueries({ queryKey: ['ads'] });
    const total = selectedAds.length;
    if (failed === 0) toast('success', `${total} Anzeige${total > 1 ? 'n' : ''} dupliziert`);
    else toast('error', `${failed} von ${total} Anzeigen konnten nicht dupliziert werden`);
  }, [selectedAds, queryClient, toast]);

  // Live deletion on Kleinanzeigen: only published ads that are still online; the rest is named as skipped.
  const handleBulkDeleteLive = useCallback(async () => {
    if (!(await confirmDeleteLiveAds(liveDeletable.length, selectedAds.length - liveDeletable.length))) return;
    toast('info', 'Löschen gestartet – der Bot entfernt die Inserate, das kann einen Moment dauern.');
    try {
      await api.post('/api/bot/delete', { ads: liveDeletable.map((a) => String(a.id)).join(',') });
      queryClient.invalidateQueries({ queryKey: ['ads'] });
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      onClear();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Fehler beim Löschen');
    }
  }, [liveDeletable, selectedAds.length, toast, queryClient, onClear]);

  if (selectedFiles.size === 0) return null;

  const count = selectedFiles.size;
  const toggleGoActive = activeFiles.length > 0
    ? inactiveFiles.length > 0 && activeFiles.length > inactiveFiles.length
    : true;

  // Dark dock (user decision): publish + edit stay visible; the ⋯ menu holds every other action
  // of the single-ad ⋮ menu that works on a selection, with the same labels and icons.
  const icon = (name: keyof typeof AD_MENU_ICONS) => <AdMenuIcon paths={AD_MENU_ICONS[name]} />;
  const menuItems: DropdownMenuItem[] = [];
  if (activeFiles.length > 0 || inactiveFiles.length > 0) {
    menuItems.push({ label: toggleGoActive ? 'Aktivieren' : 'Deaktivieren', icon: icon(toggleGoActive ? 'Aktivieren' : 'Deaktivieren'), onClick: handleBulkToggleActive });
  }
  menuItems.push({
    label: running === 'update' ? 'Aktualisierung startet …' : 'Aktualisieren',
    icon: icon('Aktualisieren'),
    onClick: () => { if (running === null) void withRunning('update', handleBulkUpdate); },
  });
  if (extendIds.length > 0) menuItems.push({ label: 'Verlängern', icon: icon('Verlängern'), onClick: handleBulkExtend });
  if (reserveIds.length > 0) menuItems.push({ label: 'Reservieren', icon: icon('Reservieren'), onClick: handleBulkReserve });
  if (releaseIds.length > 0) menuItems.push({ label: 'Reservierung aufheben', icon: icon('Freigeben'), onClick: handleBulkRelease });
  menuItems.push({ label: 'Duplizieren', icon: icon('Duplizieren'), onClick: handleBulkDuplicate });
  menuItems.push({ label: 'Aus Liste entfernen', icon: icon('Entfernen'), separator: true, onClick: handleBulkDelete });
  if (liveDeletable.length > 0) {
    menuItems.push({ label: 'Inserat löschen', icon: icon('Löschen'), danger: true, onClick: handleBulkDeleteLive });
  }

  // Portal to document.body so position:fixed works correctly.
  // The AppShell <main> has animPageEnter with transform which breaks fixed positioning.
  return createPortal(
    <>
      <div className={styles.dock} role="toolbar" aria-label="Auswahl" data-floating-dock="">
        <span className={styles.count}>
          <span className={styles.countDot} aria-hidden="true" />
          {count} Anzeige{count > 1 ? 'n' : ''}<span className="srOnly"> ausgewählt</span>
        </span>
        <DockDivider />
        <div className={styles.actions}>
          <Button variant="darkPrimary" size="sm" aria-label="Veröffentlichen" title="Veröffentlichen" loading={running === 'publish'} disabled={running !== null} onClick={() => withRunning('publish', handleBulkPublish)}>
            {running !== 'publish' && icon('Veröffentlichen')}
            <span className={styles.btnLabel}>Veröffentlichen</span>
          </Button>
          <Button variant="darkSecondary" size="sm" aria-label="Bearbeiten" title="Bearbeiten" onClick={() => setEditModalOpen(true)}>
            {icon('Bearbeiten')}
            <span className={styles.btnLabel}>Bearbeiten</span>
          </Button>
          <DockMoreButton items={menuItems} />
          <Button variant="darkSecondary" size="sm" aria-label={allSelected ? 'Alle abwählen' : 'Alle auswählen'} title={allSelected ? 'Alle abwählen' : 'Alle auswählen'} onClick={allSelected ? onClear : onSelectAll}>
            <span className={styles.longLabel}>{allSelected ? 'Alle abwählen' : 'Alle auswählen'}</span>
            {/* Phones: icon like the other dock buttons (ticked box = select all, box with minus = deselect all) */}
            <UiIcon name={allSelected ? 'squareMinus' : 'checkSquare'} className={styles.labelIcon} />
          </Button>
          <Button variant="darkSecondary" size="iconSm" onClick={onClear} aria-label="Auswahl aufheben" title="Auswahl aufheben">
            <UiIcon name="close" size={14} />
          </Button>
        </div>
      </div>
      <AdBulkEditModal
        open={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        onClear={onClear}
        selectedAds={selectedAds}
      />
    </>,
    document.body,
  );
}
