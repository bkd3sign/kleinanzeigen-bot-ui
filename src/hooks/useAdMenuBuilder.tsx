'use client';

import { useCallback, useRef } from 'react';
import { useTransitionRouter as useRouter } from '@/hooks/useTransitionRouter';
import { useQueryClient } from '@tanstack/react-query';
import { useToast, showConfirm } from '@/components/ui';
import type { DropdownMenuItem } from '@/components/ui';
import { api } from '@/lib/api/client';
import { useAds, useUpdateAdByFile } from '@/hooks/useAds';
import { useAdStats } from '@/hooks/useAdStats';
import { useUnsupportedCommandGuard } from '@/lib/bot/outdated-guard';
import { usePublishWithQuota, reportPublishOutcome } from '@/hooks/usePublishWithQuota';
import type { AdListItem } from '@/types/ad';
import type { Job } from '@/types/bot';
import { isLiveDeletable, kaStateFor, statsFor } from '@/lib/ads/status';
import { invalidatePublishQueue } from '@/hooks/usePublishQueue';
import { encodeAdFilePath } from '@/lib/ads/paths';
import { confirmExtendFees, confirmOutdatedRun, confirmRemoveAds, confirmDeleteLiveAds } from '@/lib/ads/confirmations';
import { triggerLiveDelete } from '@/lib/ads/ad-actions';
import { adEditHref } from '@/lib/ads/links';
import { shareAdLink } from '@/lib/ads/share-link';
import { selectedFirstOrder } from '@/lib/ads/quota-view';
import { formatDay } from '@/lib/format-date';
import { isExtendable, isReleasable, isReservable } from '@/lib/ads/bulk-menu';
// Same icon set as the selection dock's ⋯ menu
import { AdMenuIcon as Icon, AD_MENU_ICONS as ICONS } from '@/components/ads/adMenuIcons';

interface AdMenuOptions {
  // Each view owns its own "save as template" modal, so it supplies the opener.
  onSaveAsTemplate: (ad: AdListItem) => void;
  /** Ad files in the order the view shows them: a partial publish from the menu takes the clicked ad first, then this order. */
  order?: string[];
}

/**
 * Single source for the ⋮ action menu of an ad. Both AdTable and AdCard call
 * this hook once and use the returned builder per ad — so the action set,
 * wording, icons and behaviour stay identical across list and card views.
 */
export function useAdMenuBuilder({ onSaveAsTemplate, order }: AdMenuOptions): (ad: AdListItem) => DropdownMenuItem[] {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: allAdsData } = useAds();
  const { data: statsData } = useAdStats();
  const publishWithQuota = usePublishWithQuota();
  const guard = useUnsupportedCommandGuard();
  const updateByFile = useUpdateAdByFile();

  const refreshAds = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['ads'] });
  }, [queryClient]);

  // Fire a bot command, then surface feedback: success toast + immediate job-pill refresh.
  const runBotCommand = useCallback(
    (endpoint: string, ads: string, successMsg: string, errorMsg: string) =>
      api.post<Job>(endpoint, { ads })
        .then(() => {
          toast('success', successMsg);
          refreshAds();
          queryClient.invalidateQueries({ queryKey: ['jobs'] });
        })
        .catch((err) => toast('error', err instanceof Error ? err.message : errorMsg)),
    [toast, refreshAds, queryClient],
  );

  // publish/update: the ad list is checked against the catalog first (publish: then the quota). Feedback from the click on
  // (toast), and a second click meanwhile starts nothing.
  const checking = useRef(false);
  const runCheckedBotCommand = useCallback(async (command: 'publish' | 'update', ads: string, successMsg: string, errorMsg: string, publishOrder?: string[]) => {
    if (checking.current) return;
    checking.current = true;
    toast('info', 'Anzeigen werden geprüft …');
    try {
      if (!(await confirmOutdatedRun(command, ads))) return;
      if (command === 'update') {
        await runBotCommand('/api/bot/update', ads, successMsg, errorMsg);
        return;
      }
      const outcome = await publishWithQuota({ ads, body: { ads }, order: publishOrder });
      if (reportPublishOutcome(toast, outcome, successMsg)) {
        refreshAds();
        queryClient.invalidateQueries({ queryKey: ['jobs'] });
      }
    } catch (err) {
      toast('error', err instanceof Error ? err.message : errorMsg);
    } finally {
      checking.current = false;
    }
  }, [toast, runBotCommand, publishWithQuota, refreshAds, queryClient]);

  return useCallback((ad: AdListItem): DropdownMenuItem[] => {
    const encFile = encodeAdFilePath(ad.file);
    // KA state from the stats sync (or the bot's sync-status values without one). Mirrors the bot's applicability check: only
    // "active" ads can be reserved, only "paused" ones activated.
    const kaState = kaStateFor(ad, statsData);
    const reserved = kaState === 'paused';
    const items: DropdownMenuItem[] = [
      { label: 'Bearbeiten', icon: <Icon paths={ICONS.Bearbeiten} />, onClick: () => router.push(adEditHref(ad.file)) },
    ];
    // A queued ad is taken out first, also while it is reserved on KA (the list shows it as waiting then).
    if (ad.queued) {
      items.push({ label: 'Aus Warteschlange nehmen', icon: <Icon paths={ICONS.Entfernen} />, onClick: () => {
        toast('info', 'Wird aus der Warteschlange genommen …');
        api.post<{ removed: number }>('/api/publish-queue/remove', { files: [ad.file] })
          .then((res) => {
            invalidatePublishQueue(queryClient);
            if (res.removed > 0) toast('success', 'Aus der Warteschlange genommen');
            else toast('info', 'Wartet nicht mehr – die Anzeige wird schon veröffentlicht oder wurde entfernt');
          })
          .catch((err) => toast('error', err instanceof Error ? err.message : 'Fehler beim Entfernen aus der Warteschlange'));
      } });
    }
    // Reserved ads: the KA sync owns `active` (it would undo a local toggle), and the bot
    // skips them on publish/update — only "Reservierung aufheben" is meaningful.
    if (!reserved) {
      items.push({ label: !ad.active ? 'Aktivieren' : 'Deaktivieren', icon: <Icon paths={!ad.active ? ICONS.Aktivieren : ICONS.Deaktivieren} />, onClick: () => {
        const newActive = !ad.active;
        updateByFile.mutate(
          { filename: ad.file, data: { active: newActive } },
          {
            onSuccess: () => toast('success', newActive ? 'Anzeige aktiviert' : 'Anzeige deaktiviert'),
            onError: (err) => toast('error', err instanceof Error ? err.message : 'Fehler beim Ändern des Status'),
          },
        );
      } });
      if (!ad.queued) {
        items.push({ label: ad.id ? 'Erneut veröffentlichen' : 'Veröffentlichen', icon: <Icon paths={ICONS.Veröffentlichen} />, onClick: async () => {
          if (!ad.id) {
            const allDrafts = (allAdsData?.ads ?? []).filter(a => !a.id);
            const ok = await showConfirm(
              'Alle neuen Anzeigen veröffentlichen',
              'Wichtig: Da „' + (ad.title || 'diese Anzeige') + '" noch keine Kleinanzeigen-ID hat, werden alle neuen Anzeigen in deinem Workspace veröffentlicht – nicht nur diese eine.',
              'Alle neuen veröffentlichen',
              'Abbrechen',
              allDrafts.length > 1 ? allDrafts.map(a => a.title || '(Ohne Titel)') : undefined,
            );
            if (!ok) return;
          }
          runCheckedBotCommand('publish', ad.id ? String(ad.id) : 'new', 'Veröffentlichung gestartet', 'Fehler beim Veröffentlichen', selectedFirstOrder([ad.file], order));
        } });
      }
      // The bot saves the ad as a draft on Kleinanzeigen without publishing it; it cannot delete drafts, so a second run makes a second one.
      // Older bots lack the command: the entry stays visible and the click shows the „Bot veraltet“ modal.
      if (!ad.id && ad.active !== false) {
        items.push({ label: 'Als Entwurf zu Kleinanzeigen', icon: <Icon paths={ICONS.Entwurf} />, onClick: async () => {
          if (!(await guard('draft', 'Als Entwurf zu Kleinanzeigen'))) return;
          if (ad.ka_draft) {
            const day = formatDay(ad.ka_draft.saved_at);
            const name = `„${ad.title || 'Diese Anzeige'}“`;
            const again = await showConfirm(
              'Schon als Entwurf gespeichert',
              ad.ka_draft.uncertain
                ? `${name} wurde am ${day} eventuell als Entwurf bei Kleinanzeigen gespeichert. Ein erneuter Lauf kann einen zweiten Entwurf anlegen.`
                : `${name} liegt seit ${day} als Entwurf bei Kleinanzeigen. Ein erneuter Lauf legt einen zweiten Entwurf an.`,
              'Trotzdem speichern',
              'Abbrechen',
            );
            if (!again) return;
          }
          api.post<Job>('/api/bot/draft', { files: [ad.file] })
            .then(() => {
              toast('success', 'Entwurf wird bei Kleinanzeigen gespeichert');
              queryClient.invalidateQueries({ queryKey: ['jobs'] });
            })
            .catch((err) => toast('error', err instanceof Error ? err.message : 'Fehler beim Speichern des Entwurfs'));
        } });
      }
    }
    if (ad.id) {
      if (!reserved) {
        items.push({ label: 'Aktualisieren', icon: <Icon paths={ICONS.Aktualisieren} />, onClick: () => runCheckedBotCommand('update', String(ad.id), 'Aktualisierung gestartet', 'Fehler beim Aktualisieren') });
      }
      if (isExtendable(ad, statsData)) {
        items.push({ label: 'Verlängern', icon: <Icon paths={ICONS.Verlängern} />, onClick: async () => {
          if (await confirmExtendFees('extend', { ads: String(ad.id) })) await runBotCommand('/api/bot/extend', String(ad.id), 'Verlängerung gestartet', 'Fehler beim Verlängern');
        } });
      }
      if (isReservable(ad, statsData)) {
        items.push({ label: 'Reservieren', icon: <Icon paths={ICONS.Reservieren} />, onClick: async () => {
          if (!(await guard('reserve', 'Reservieren'))) return;
          runBotCommand('/api/bot/reserve', String(ad.id), 'Reservierung gestartet', 'Fehler beim Reservieren');
        } });
      } else if (isReleasable(ad, statsData)) {
        items.push({ label: 'Reservierung aufheben', icon: <Icon paths={ICONS.Freigeben} />, onClick: async () => {
          if (!(await guard('activate', 'Reservierung aufheben'))) return;
          runBotCommand('/api/bot/activate', String(ad.id), 'Reservierung wird aufgehoben', 'Fehler beim Aufheben der Reservierung');
        } });
      }
    }
    items.push({ label: 'Duplizieren', icon: <Icon paths={ICONS.Duplizieren} />, onClick: () => {
      api.post(`/api/ads/duplicate/${encFile}`)
        .then(() => { refreshAds(); toast('success', 'Anzeige dupliziert'); })
        .catch((err) => toast('error', err instanceof Error ? err.message : 'Fehler beim Duplizieren'));
    } });
    items.push({ label: 'Als Vorlage speichern', icon: <Icon paths={ICONS.Vorlage} />, onClick: () => onSaveAsTemplate(ad) });
    // Only a published ad has a link, and only the stats sync knows its real address (with the slug).
    const shareUrl = ad.id ? statsFor(ad, statsData)?.url : null;
    if (shareUrl) items.push({ label: 'Teilen', icon: <Icon paths={ICONS.Teilen} />, onClick: () => shareAdLink(shareUrl, toast) });
    items.push({ label: 'Aus Liste entfernen', icon: <Icon paths={ICONS.Entfernen} />, separator: true, onClick: async () => {
      if (!(await confirmRemoveAds(1, ad.title))) return;
      api.delete(`/api/ads/by-file/${encFile}`)
        .then(() => { refreshAds(); toast('success', 'Anzeige entfernt'); })
        .catch((err) => toast('error', err instanceof Error ? err.message : 'Fehler beim Entfernen'));
    } });
    if (isLiveDeletable(ad)) {
      items.push({ label: 'Inserat löschen', icon: <Icon paths={ICONS.Löschen} />, danger: true, onClick: async () => {
        if (!(await confirmDeleteLiveAds(1, 0, ad.title))) return;
        triggerLiveDelete(String(ad.id), toast, refreshAds);
      } });
    }
    return items;
  }, [router, allAdsData, statsData, guard, updateByFile, toast, refreshAds, runBotCommand, runCheckedBotCommand, onSaveAsTemplate, order, queryClient]);
}
