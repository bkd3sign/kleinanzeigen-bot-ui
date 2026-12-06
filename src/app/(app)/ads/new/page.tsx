'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTransitionRouter } from '@/hooks/useTransitionRouter';
import { releaseLeaveGuard } from '@/lib/navigation/leave-guard';
import { useAuth } from '@/hooks/useAuth';
import { useCreateAd } from '@/hooks/useAds';
import { useConfigDefaults } from '@/lib/api/queries/system';
import { AdForm, type AdFormData } from '@/components/ads/AdForm/AdForm';
import { PageLoader, useToast, showConfirm } from '@/components/ui';
import type { AdCreateInput } from '@/validation/schemas';
import { api } from '@/lib/api/client';
import { useQuota } from '@/hooks/useQuota';
import { quotaFormHint } from '@/lib/ads/quota-bar';
import { quotaForCategory } from '@/lib/ads/quota-view';
import { takeAiAdHints, type AiAdHints } from '@/lib/ads/ai-ad-hints';
import { confirmOutdatedRun } from '@/lib/ads/confirmations';
import { usePublishWithQuota, reportPublishOutcome } from '@/hooks/usePublishWithQuota';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { useSharedContent, useSharedSummary } from '@/hooks/useSharedContent';
import { SHARED_TEXT_MAX } from '@/lib/pwa/share-inbox';
import { ShareChoiceDialog } from '@/components/ads/ShareChoiceDialog/ShareChoiceDialog';
import { rescueAdAsOfflineDraft, OFFLINE_RESCUE_TOAST } from '@/lib/ads/offline-rescue';
import { OFFLINE_DRAFT_ID_KEY } from '@/lib/ads/offline-draft-client';

export default function NewAdPage() {
  const router = useTransitionRouter();
  // Handed over by the AI page (?from=ai): the generated ad exists only in this form until it is saved.
  const searchParams = useSearchParams();
  const fromAi = searchParams.get('from') === 'ai';
  // Photos/text shared to the installed app (?shared=<id>, see the share target of the service worker).
  const sharedId = searchParams.get('shared');
  const createAd = useCreateAd();
  const { user } = useAuth();
  const { data: configData, isLoading: configLoading } = useConfigDefaults();
  const { toast } = useToast();
  const publishWithQuota = usePublishWithQuota();
  const { view: quotaView, catalog: quotaCatalog } = useQuota();
  const [isPublishing, setIsPublishing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [aiData, setAiData] = useState<AdFormData | null>(null);
  const [aiFiles, setAiFiles] = useState<File[]>([]);
  const [lockedFields, setLockedFields] = useState<string[]>([]);
  const [templateName, setTemplateName] = useState<string | undefined>();
  const [sourceAdFile, setSourceAdFile] = useState<string | undefined>();
  const [templateSlug, setTemplateSlug] = useState<string | undefined>();
  const [appDraftFile, setAppDraftFile] = useState<string | undefined>();
  const [offlineDraftId, setOfflineDraftId] = useState<string | undefined>();
  const [aiHints, setAiHints] = useState<AiAdHints | null>(null);
  const [checked, setChecked] = useState(false);
  const pendingFilesRef = useRef<File[]>([]);

  // Shared photos/text: with AI available the user first chooses how to continue; the share stays in the inbox
  // until the consuming page (this form or the AI page) reads and deletes it.
  const { isAiAvailable, isLoading: aiLoading } = useAiAvailable();
  const summary = useSharedSummary(sharedId);
  const [shareChoice, setShareChoice] = useState<'manual' | null>(null);
  const shareDeciding = !!sharedId && (summary.loading || aiLoading);
  const shareHasContent = !!sharedId && !shareDeciding && (summary.count > 0 || summary.hasText);
  const needsShareChoice = shareHasContent && isAiAvailable && shareChoice === null;
  const useShareManually = shareHasContent && (!isAiAvailable || shareChoice === 'manual');
  const shared = useSharedContent(sharedId, { enabled: useShareManually });
  const sharedDescription = shared.text.slice(0, SHARED_TEXT_MAX);

  useEffect(() => {
    if (sharedId && !shareDeciding && !shareHasContent) toast('info', 'Die geteilten Inhalte sind nicht mehr verfügbar.');
    // Once per share id; toast identity must not retrigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedId, shareDeciding, shareHasContent]);
  useEffect(() => {
    if (!shared.loading && shared.text.length > SHARED_TEXT_MAX) {
      toast('info', `Der geteilte Text war länger als ${SHARED_TEXT_MAX} Zeichen und wurde gekürzt.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared.loading, shared.text]);

  // Check for AI-generated ad data and template info in sessionStorage (one-time read)
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('ai_ad_data');
      let handedTitle: string | undefined;
      if (raw) {
        const parsed = JSON.parse(raw);
        handedTitle = typeof parsed?.title === 'string' ? parsed.title : undefined;
        setAiData(parsed);
        sessionStorage.removeItem('ai_ad_data');
      }
      // Read (and removed) on every load; applies only to the ad just handed over. Strict Mode runs
      // this effect twice: the second run finds nothing and must not wipe the first one's result.
      const hints = takeAiAdHints(sessionStorage, handedTitle);
      if (hints) setAiHints(hints);
      const win = window as unknown as Record<string, unknown>;
      const staged = win.__aiStagedFiles as File[] | undefined;
      if (staged?.length) {
        setAiFiles(staged);
        delete win.__aiStagedFiles;
      }
      const locked = sessionStorage.getItem('template_locked_fields');
      if (locked) {
        setLockedFields(JSON.parse(locked));
        sessionStorage.removeItem('template_locked_fields');
      }
      const tplName = sessionStorage.getItem('template_name');
      if (tplName) {
        setTemplateName(tplName);
        sessionStorage.removeItem('template_name');
      }
      const srcFile = sessionStorage.getItem('template_source_ad_file');
      if (srcFile) {
        setSourceAdFile(srcFile);
        sessionStorage.removeItem('template_source_ad_file');
      }
      const tplSlug = sessionStorage.getItem('template_slug');
      if (tplSlug) {
        setTemplateSlug(tplSlug);
        sessionStorage.removeItem('template_slug');
      }
      const draftFile = sessionStorage.getItem('app_draft_file');
      if (draftFile) {
        setAppDraftFile(draftFile);
        sessionStorage.removeItem('app_draft_file');
      }
      const offlineId = sessionStorage.getItem(OFFLINE_DRAFT_ID_KEY);
      if (offlineId) {
        setOfflineDraftId(offlineId);
        sessionStorage.removeItem(OFFLINE_DRAFT_ID_KEY);
      }
    } catch {
      // Ignore parse errors
    }
    setChecked(true);
  }, []);

  const uploadPendingFiles = useCallback(
    async (adFile: string): Promise<boolean> => {
      const files = pendingFilesRef.current;
      if (!files.length) return true;
      const url = '/api/images/upload?file=' + encodeURIComponent(adFile);
      let failed = 0;
      // Upload one file at a time to avoid body size limits (large iPhone photos)
      for (const file of files) {
        const formData = new FormData();
        formData.append('files', file);
        try {
          const res = await api.upload<{ rejected?: { name: string; reason: string }[] }>(url, formData);
          for (const r of res.rejected ?? []) {
            failed++;
            toast('error', `${r.name}: ${r.reason}`);
          }
        } catch (err) {
          failed++;
          toast('error', `Bild „${file.name}" konnte nicht hochgeladen werden: ${(err as Error).message}`);
        }
      }
      pendingFilesRef.current = [];
      return failed === 0;
    },
    [toast],
  );

  // The images of an adopted offline draft live only on the server: it goes after the ad AND every photo were saved.
  const retireOfflineDraft = useCallback(
    async (photosSaved: boolean) => {
      if (!offlineDraftId || !photosSaved) return;
      try {
        await api.delete(`/api/offline-drafts/${encodeURIComponent(offlineDraftId)}`);
      } catch (err) {
        toast('info', `Der Offline-Entwurf konnte nicht entfernt werden – lösche ihn in der Entwurfsliste: ${(err as Error).message}`);
      }
    },
    [offlineDraftId, toast],
  );

  const handleSubmit = useCallback(
    async (data: AdCreateInput) => {
      // No connection: save the ad as an offline draft.
      if (!navigator.onLine && user?.id) {
        const rescued = await rescueAdAsOfflineDraft(user.id, data, pendingFilesRef.current);
        if (rescued.saved) {
          toast('info', OFFLINE_RESCUE_TOAST);
          releaseLeaveGuard();
          router.push('/ads');
          return;
        }
        if (rescued.error) {
          toast('error', rescued.error);
          return;
        }
      }
      setIsSaving(true);
      try {
        const payload = { ...data, _template_slug: templateSlug, _app_draft: appDraftFile };
        const result = await createAd.mutateAsync(payload as AdCreateInput) as { file: string };
        const photosSaved = await uploadPendingFiles(result.file);
        await retireOfflineDraft(photosSaved);
        releaseLeaveGuard();
        router.push('/ads');
      } catch (err) {
        toast('error', (err as Error).message);
      } finally {
        setIsSaving(false);
      }
    },
    [createAd, router, uploadPendingFiles, retireOfflineDraft, toast, templateSlug, appDraftFile, user],
  );

  const handlePublish = useCallback(
    async (data: AdCreateInput) => {
      // Offline: save as an offline draft, no publish confirmation.
      if (!navigator.onLine && user?.id) {
        const rescued = await rescueAdAsOfflineDraft(user.id, data, pendingFilesRef.current);
        if (rescued.saved) {
          toast('info', OFFLINE_RESCUE_TOAST + ' Veröffentlichen musst du online erneut starten.');
          releaseLeaveGuard();
          router.push('/ads');
          return;
        }
        if (rescued.error) {
          toast('error', rescued.error);
          return;
        }
      }
      // At the limit the dialog „Limit erreicht“ is the answer to the tap: no generic „alle neuen“ question before it.
      const atLimit = !!quotaFormHint(quotaForCategory(quotaView, quotaCatalog, data.category))?.blocked;
      if (!atLimit) {
        const confirmed = await showConfirm(
          'Alle neuen Anzeigen veröffentlichen',
          'Da die Anzeige noch keine ID hat, werden alle unveröffentlichten Anzeigen in deinem Workspace veröffentlicht:',
          'Veröffentlichen',
          'Abbrechen',
          [
            'Nicht nur diese Anzeige, sondern alle Entwürfe ohne ID',
            'Der Bot läuft im Hintergrund und veröffentlicht der Reihe nach',
            'Du wirst auf die Anzeigenübersicht weitergeleitet',
          ],
        );
        if (!confirmed) return;
      }

      setIsPublishing(true);
      try {
        const payload = { ...data, _template_slug: templateSlug, _app_draft: appDraftFile };
        const result = await createAd.mutateAsync(payload as AdCreateInput) as { file: string };
        const photosSaved = await uploadPendingFiles(result.file);
        await retireOfflineDraft(photosSaved);
        // New ad has no ID yet — publish all new (unpublished) ads. Order: outdated check, then the quota dialog.
        if (await confirmOutdatedRun('publish', 'new')) {
          // The ad just saved comes first: „N veröffentlichen“ takes it before the other new ads.
          const outcome = await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true, order: [result.file] });
          reportPublishOutcome(toast, outcome, 'Veröffentlichung gestartet', 'Gespeichert – Veröffentlichung abgebrochen');
        } else {
          toast('info', 'Gespeichert – Veröffentlichung abgebrochen');
        }

        releaseLeaveGuard();
        router.push('/ads');
      } catch (err) {
        toast('error', (err as Error).message);
      } finally {
        setIsPublishing(false);
      }
    },
    [createAd, toast, router, uploadPendingFiles, retireOfflineDraft, templateSlug, appDraftFile, publishWithQuota, quotaView, quotaCatalog, user],
  );

  // Wait for sessionStorage check, config defaults and the shared content
  if (!checked || configLoading || shareDeciding || (useShareManually && shared.loading)) {
    return <PageLoader />;
  }

  if (needsShareChoice) {
    return (
      <>
        <PageLoader />
        <ShareChoiceDialog
          count={summary.count}
          onAi={() => router.replace(`/ads/ai?shared=${encodeURIComponent(sharedId!)}`)}
          onManual={() => setShareChoice('manual')}
        />
      </>
    );
  }

  const configDefaults = configData?.ad_defaults ?? {};
  const formFiles = [...aiFiles, ...shared.files];

  // Merge AI data with config defaults; shared title/text only fill what the handed-over ad leaves empty
  const defaultValues: AdFormData = {
    ...aiData,
    ...(shared.title && !aiData?.title ? { title: shared.title } : {}),
    ...(sharedDescription && !aiData?.description ? { description: sharedDescription } : {}),
  };

  return (
    <AdForm
      defaultValues={defaultValues}
      initialFiles={formFiles.length > 0 ? formFiles : undefined}
      pendingFilesRef={pendingFilesRef}
      guardLeave
      unsavedStart={(fromAi && aiData !== null) || useShareManually}
      onSubmit={handleSubmit}
      onPublishAndSave={handlePublish}
      onDelete={() => { releaseLeaveGuard(); router.push('/ads'); }}
      deleteLabel="Verwerfen"
      isPublishing={isPublishing}
      isSubmitting={isSaving}
      configDefaults={configDefaults}
      lockedFields={lockedFields.length > 0 ? lockedFields : undefined}
      templateName={templateName}
      adFile={sourceAdFile}
      categoryHints={aiHints}
    />
  );
}
