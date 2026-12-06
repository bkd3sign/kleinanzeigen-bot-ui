'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTransitionRouter as useRouter } from '@/hooks/useTransitionRouter';
import { Badge, Button, ShowMoreList, Thumb, UiIcon, showConfirm, useToast } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { useAppDrafts, useDeleteOfflineDraft, useDiscardAppDraft, useOfflineDrafts } from '@/hooks/useAds';
import { useCategoryName } from '@/hooks/useCategories';
import { api } from '@/lib/api/client';
import { encodeAdFilePath } from '@/lib/ads/paths';
import { AI_AD_HINTS_KEY } from '@/lib/ads/ai-ad-hints';
import { prepareOfflineDraftTakeOver } from '@/lib/ads/offline-draft-client';
import type { AppDraftItem, OfflineDraftItem } from '@/types/ad';
import { useSaveData } from '@/hooks/useSaveData';
import { thumbUrl } from '@/lib/images/thumb-url';
import { formatDayMonthTime } from '@/lib/format-date';
import { uploadDraftsNow } from '@/lib/pwa/draft-store';
import { useDeviceDraftCount } from '@/hooks/useDeviceDraftCount';
import { useOnline } from '@/hooks/useOnline';
import { draftUploadToast } from '@/lib/pwa/draft-upload-toast';
import styles from './AppDraftsPanel.module.scss';

const imageCount = (n: number) => `${n} Bild${n === 1 ? '' : 'er'}`;

/** Where the thumbnail route finds an offline draft's photos: relative to the workspace, next to `draft.json`. */
const offlineDraftFile = (id: string) => `.offline-drafts/${id}/draft.json`;

type DraftEntry = { kind: 'app'; draft: AppDraftItem } | { kind: 'offline'; draft: OfflineDraftItem };

/**
 * Drafts waiting to be taken over, in one list: online drafts imported by `download --ads=drafts` (badge „App“) and
 * drafts written offline on a device and uploaded by the app (badge „Offline“). „Übernehmen“ opens /ads/new
 * prefilled; saving turns it into a regular local draft in ads/.
 */
export function AppDraftsPanel() {
  const { data } = useAppDrafts();
  const { data: offlineData } = useOfflineDrafts();
  const discard = useDiscardAppDraft();
  const deleteOffline = useDeleteOfflineDraft();
  const saveData = useSaveData();
  const categoryName = useCategoryName('full');
  const router = useRouter();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const userId = user?.id;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // Collapsed strip by default: the list opens on „Ansehen“ so it does not push the ads down.
  const [open, setOpen] = useState(false);
  const listId = useId();
  const [uploading, setUploading] = useState(false);
  const navigatorOnLine = useOnline();
  // True when the last upload pass could not authenticate (refresh cookie gone): the drafts
  // wait for a new login and the panel says so. user === null only means auth is loading.
  const [draftsWaitingForLogin, setDraftsWaitingForLogin] = useState(false);

  // Drafts that only exist on this device (not uploaded yet); other devices never see them.
  const { count: localCount, refresh: refreshLocal } = useDeviceDraftCount(userId);

  // Fewer drafts waiting here after a pass (also a background one) = more on the server: reload that list too.
  const previousCount = useRef(localCount);
  useEffect(() => {
    if (localCount < previousCount.current) void queryClient.invalidateQueries({ queryKey: ['ads', 'offline-drafts'] });
    previousCount.current = localCount;
  }, [localCount, queryClient]);

  const handleTakeOver = useCallback(async (draft: AppDraftItem) => {
    setBusyKey(draft.file);
    try {
      const result = await api.post<{ ad_data: Record<string, unknown>; source_ad_file: string }>(
        `/api/ads/app-drafts/${encodeAdFilePath(draft.file)}`,
      );
      sessionStorage.setItem('ai_ad_data', JSON.stringify(result.ad_data));
      sessionStorage.removeItem(AI_AD_HINTS_KEY); // hints belong to a generator hand-over only
      sessionStorage.setItem('template_source_ad_file', result.source_ad_file);
      sessionStorage.setItem('app_draft_file', result.source_ad_file);
      router.push('/ads/new');
    } catch (err) {
      toast('error', (err as Error).message);
      setBusyKey(null);
    }
  }, [router, toast]);

  const handleTakeOverOffline = useCallback(async (draft: OfflineDraftItem) => {
    // Photos that never arrived (the device lost its copy, or it is still uploading): take it over with the rest only on purpose
    const present = draft.images.filter(Boolean).length;
    if (!draft.complete) {
      const confirmed = await showConfirm(
        'Nicht alle Fotos angekommen',
        `„${draft.title || 'Ohne Titel'}“: ${present} von ${draft.imageCount} ${draft.imageCount === 1 ? 'Foto ist' : 'Fotos sind'} auf dem Server.`,
        'Trotzdem übernehmen',
        'Abbrechen',
        [
          'Die Anzeige öffnet sich mit den vorhandenen Fotos; fehlende kannst du im Formular hinzufügen',
          'Liegt der Entwurf noch auf einem Gerät, lädt es die übrigen Fotos nach – dann lieber warten',
        ],
        'accent',
      );
      if (!confirmed) return;
    }
    setBusyKey(draft.id);
    try {
      await prepareOfflineDraftTakeOver(draft.id, { partial: !draft.complete });
      router.push('/ads/new');
    } catch (err) {
      toast('error', (err as Error).message);
      setBusyKey(null);
    }
  }, [router, toast]);

  const handleDiscard = useCallback(async (draft: AppDraftItem) => {
    const confirmed = await showConfirm(
      'Entwurf verwerfen',
      `„${draft.title || 'Ohne Titel'}“ wird hier entfernt und beim nächsten Entwurfs-Import nicht erneut geholt.`,
      'Verwerfen',
      'Abbrechen',
      ['Der Entwurf bleibt in deinem Kleinanzeigen-Konto (App) erhalten'],
      'dangerSolid',
    );
    if (!confirmed) return;
    try {
      await discard.mutateAsync(draft.file);
    } catch (err) {
      toast('error', (err as Error).message);
    }
  }, [discard, toast]);

  const handleDeleteOffline = useCallback(async (draft: OfflineDraftItem) => {
    const confirmed = await showConfirm(
      'Offline-Entwurf löschen',
      `„${draft.title || 'Ohne Titel'}“ wird mit allen Fotos gelöscht.`,
      'Löschen',
      'Abbrechen',
      ['Das lässt sich nicht rückgängig machen'],
      'dangerSolid',
    );
    if (!confirmed) return;
    try {
      await deleteOffline.mutateAsync(draft.id);
    } catch (err) {
      toast('error', (err as Error).message);
    }
  }, [deleteOffline, toast]);

  const uploadLocal = useCallback(async () => {
    setUploading(true);
    try {
      const result = await uploadDraftsNow();
      const { type, message } = draftUploadToast(result);
      toast(type, message);
      setDraftsWaitingForLogin(!!result.needsLogin);
      if (result.uploaded > 0) await queryClient.invalidateQueries({ queryKey: ['ads', 'offline-drafts'] });
    } finally {
      setUploading(false);
      await refreshLocal();
    }
  }, [queryClient, refreshLocal, toast]);

  // The automatic passes run in PwaHost: listen for their result so the panel names the
  // waiting reason without the user pressing the button.
  useEffect(() => {
    const onDraftsChanged = (event: Event) => {
      // The automatic pass reports why it could not deliver; without a detail it succeeded.
      setDraftsWaitingForLogin(Boolean((event as CustomEvent<{ needsLogin?: boolean }>).detail?.needsLogin));
    };
    window.addEventListener('kb:drafts-changed', onDraftsChanged);
    return () => window.removeEventListener('kb:drafts-changed', onDraftsChanged);
  }, []);

  const drafts = data?.drafts ?? [];
  const offlineDrafts = offlineData?.drafts ?? [];
  const total = drafts.length + offlineDrafts.length;
  const entries: DraftEntry[] = [
    ...drafts.map((draft): DraftEntry => ({ kind: 'app', draft })),
    ...offlineDrafts.map((draft): DraftEntry => ({ kind: 'offline', draft })),
  ];
  if (total === 0 && localCount === 0) return null;
  const count = total + localCount;
  // Up to two stacked thumbs in the strip: the first photos of the waiting drafts.
  const previews = [
    ...drafts.map((d) => (d.first_image ? thumbUrl(d.file, d.first_image, saveData) : null)),
    ...offlineDrafts.map((d) => {
      const first = d.images.find(Boolean);
      return first ? thumbUrl(offlineDraftFile(d.id), first, saveData) : null;
    }),
  ].slice(0, 2);

  return (
    <section className={styles.panel}>
      <div className={styles.strip}>
        {previews.length > 0 && (
          <span className={styles.stack} aria-hidden="true">
            {previews.map((src, i) => <Thumb key={i} variant="stack" src={src} />)}
          </span>
        )}
        <span className={styles.title}>{count === 1 ? '1 Entwurf' : `${count} Entwürfe`} zum Übernehmen</span>
        {total > 0 && (
          <Button size="sm" variant="secondary" className={`touchTarget ${styles.toggle}`} aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
            {open ? 'Zuklappen' : 'Ansehen'}
            <span className={open ? styles.chevronOpen : styles.chevron}><UiIcon name="chevronDown" size={14} /></span>
          </Button>
        )}
      </div>
      {localCount > 0 && (
        <div className={styles.local}>
          <span className={styles.localText}>
            {localCount === 1 ? '1 Entwurf' : `${localCount} Entwürfe`} noch auf diesem Gerät
            {!navigatorOnLine && ' – keine Verbindung, wird automatisch hochgeladen, sobald du online bist'}
            {navigatorOnLine && draftsWaitingForLogin && ' – Anmeldung abgelaufen, nach der Anmeldung wird automatisch hochgeladen'}
          </span>
          <Button size="sm" variant="secondary" className="touchTarget" loading={uploading} onClick={() => { void uploadLocal(); }}>
            Jetzt hochladen
          </Button>
        </div>
      )}
      {open && (
        <ShowMoreList items={entries} id={listId}>
          {(shown, id) => (
            <ul id={id} className={styles.list}>
              {shown.map((entry) => {
                if (entry.kind === 'app') {
                  const draft = entry.draft;
                  return (
                    <li key={draft.file} className={styles.item}>
                      <Thumb variant="draft" src={draft.first_image ? thumbUrl(draft.file, draft.first_image, saveData) : null} alt={draft.title || ''} decorative={!draft.first_image} />
                      <div className={styles.text}>
                        <span className={styles.itemTitle}>
                          <Badge variant="info">App</Badge>
                          <span className={styles.itemTitleText}>{draft.title || 'Ohne Titel'}</span>
                        </span>
                        <span className={styles.meta}>
                          {[draft.category ? categoryName(draft.category) : 'Keine Kategorie', imageCount(draft.images)].join(' · ')}
                        </span>
                      </div>
                      <div className={styles.actions}>
                        <Button size="sm" variant="primary" className={styles.actionBtn} loading={busyKey === draft.file} onClick={() => handleTakeOver(draft)}>
                          Übernehmen
                        </Button>
                        <Button size="sm" variant="secondary" className={styles.actionBtn} onClick={() => handleDiscard(draft)}>
                          Verwerfen
                        </Button>
                      </div>
                    </li>
                  );
                }
                const draft = entry.draft;
                const firstImage = draft.images.find(Boolean);
                return (
                  <li key={draft.id} className={styles.item}>
                    <Thumb variant="draft" src={firstImage ? thumbUrl(offlineDraftFile(draft.id), firstImage, saveData) : null} alt={draft.title || ''} decorative={!firstImage} />
                    <div className={styles.text}>
                      <span className={styles.itemTitle}>
                        <Badge variant="warning">Offline</Badge>
                        <span className={styles.itemTitleText}>{draft.title || 'Ohne Titel'}</span>
                      </span>
                      <span className={styles.meta}>
                        {draft.complete
                          ? [formatDayMonthTime(draft.createdAt), imageCount(draft.imageCount)].join(' · ')
                          : `${formatDayMonthTime(draft.createdAt)} · ${draft.images.filter(Boolean).length} von ${draft.imageCount} Fotos angekommen`}
                      </span>
                    </div>
                    <div className={styles.actions}>
                      <Button size="sm" variant="primary" className={styles.actionBtn} loading={busyKey === draft.id} onClick={() => handleTakeOverOffline(draft)}>
                        Übernehmen
                      </Button>
                      <Button size="sm" variant="secondary" className={styles.actionBtn} onClick={() => handleDeleteOffline(draft)}>
                        Löschen
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </ShowMoreList>
      )}
    </section>
  );
}
