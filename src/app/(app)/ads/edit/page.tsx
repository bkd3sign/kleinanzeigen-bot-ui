'use client';

import { useCallback, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTransitionRouter } from '@/hooks/useTransitionRouter';
import { confirmLeave, rearmLeaveGuard, releaseLeaveGuard } from '@/lib/navigation/leave-guard';
import { useAdByFile, useUpdateAdByFile, useDeleteAdByFile, useDuplicateAd } from '@/hooks/useAds';
import { useAdIssue } from '@/hooks/useJobs';
import { AdForm, type AdFormData } from '@/components/ads/AdForm/AdForm';
import { SaveAsTemplateModal } from '@/components/ads/SaveAsTemplateModal';
import { Button, EmptyState, PageLoader, UiIcon, useToast } from '@/components/ui';
import { confirmOutdatedRun, confirmRemoveAds } from '@/lib/ads/confirmations';
import { formPriceDefault } from '@/lib/ads/pricing';
import type { AdCreateInput } from '@/validation/schemas';
import type { Job } from '@/types/bot';
import { api } from '@/lib/api/client';
import { useResolvedImages } from '@/hooks/useResolvedImages';
import { useConfigDefaults } from '@/lib/api/queries/system';
import { adEditHref } from '@/lib/ads/links';
import { usePublishWithQuota, reportPublishOutcome } from '@/hooks/usePublishWithQuota';

export default function EditAdPage() {
  const router = useTransitionRouter();
  const searchParams = useSearchParams();
  const file = searchParams.get('file') ?? '';
  const jobId = searchParams.get('job');
  const { data: ad, isLoading, isError, refetch: refetchAd } = useAdByFile(file || null);
  const { data: issue } = useAdIssue(jobId, file);
  const updateAd = useUpdateAdByFile();
  const deleteAd = useDeleteAdByFile();
  const duplicateAd = useDuplicateAd();
  const { isLoading: configLoading, data: configData } = useConfigDefaults();
  const { toast } = useToast();
  const publishWithQuota = usePublishWithQuota();
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  // Keyed by file inside the hook: the page stays mounted when only ?file= changes.
  const resolvedImages = useResolvedImages(file, ad);

  const handleSubmit = useCallback(
    async (data: AdCreateInput) => {
      if (!file) return;
      await updateAd.mutateAsync({ filename: file, data });
      releaseLeaveGuard();
      router.push('/ads');
    },
    [file, updateAd, router],
  );

  const handlePublish = useCallback(
    async (data: AdCreateInput) => {
      if (!file) return;
      setIsPublishing(true);
      try {
        await updateAd.mutateAsync({ filename: file, data });
        // Use specific ad ID if available, otherwise publish all new. Order: outdated check, then the quota dialog.
        const adId = ad?.id ? String(ad.id) : 'new';
        if (!(await confirmOutdatedRun('publish', adId))) {
          toast('info', 'Gespeichert – Veröffentlichung abgebrochen');
          return;
        }
        const outcome = await publishWithQuota({ ads: adId, body: { ads: adId }, offerDraft: true, order: [file] });
        // „Als Entwurf speichern“ on an ad that is online: the changes are saved, it is not an unpublished draft.
        reportPublishOutcome(toast, outcome, 'Veröffentlichung gestartet', 'Gespeichert – Veröffentlichung abgebrochen',
          ad?.id ? 'Änderungen gespeichert – nicht erneut veröffentlicht' : undefined);
        if (outcome.status !== 'cancelled') {
          releaseLeaveGuard();
          router.push('/ads');
        }
      } catch (err) {
        toast('error', (err as Error).message);
      } finally {
        setIsPublishing(false);
      }
    },
    [file, ad, updateAd, toast, router, publishWithQuota],
  );

  const handleUpdate = useCallback(
    async (data: AdCreateInput) => {
      if (!file || !ad?.id) return;
      setIsUpdating(true);
      try {
        await updateAd.mutateAsync({ filename: file, data });
        if (!(await confirmOutdatedRun('update', String(ad.id)))) {
          toast('info', 'Gespeichert – Aktualisierung abgebrochen');
          return;
        }
        await api.post<Job>('/api/bot/update', { ads: String(ad.id) });
        toast('success', 'Aktualisierung gestartet');
        releaseLeaveGuard();
        router.push('/ads');
      } catch (err) {
        toast('error', (err as Error).message);
      } finally {
        setIsUpdating(false);
      }
    },
    [file, ad, updateAd, toast, router],
  );

  const handleDelete = useCallback(async () => {
    const confirmed = await confirmRemoveAds(1, ad?.title);
    if (!confirmed) return;
    try {
      await deleteAd.mutateAsync(file);
      toast('success', 'Anzeige gelöscht');
      releaseLeaveGuard();
      router.push('/ads');
    } catch (err) {
      toast('error', (err as Error).message);
    }
  }, [file, ad?.title, deleteAd, toast, router]);

  const handleDuplicate = useCallback(async () => {
    // The copy is made from the stored ad, not from the form: unsaved edits would be lost, so ask first.
    if (!(await confirmLeave())) return;
    try {
      const result = await duplicateAd.mutateAsync(file);
      toast('success', 'Anzeige dupliziert');
      // Navigate to the new ad's edit page
      const newFile = (result as { file?: string })?.file;
      if (newFile) {
        releaseLeaveGuard();
        router.push(adEditHref(newFile));
      } else {
        // No copy to open: the edits are still on screen, keep guarding them.
        rearmLeaveGuard();
      }
    } catch (err) {
      rearmLeaveGuard();
      toast('error', (err as Error).message);
    }
  }, [file, duplicateAd, toast, router]);

  // Wait for both the ad and its resolved image list before mounting the form —
  // useForm reads defaultValues only once at mount, so resolvedImages must be ready first.
  if (isLoading || configLoading || (!isError && resolvedImages === null)) {
    return <PageLoader />;
  }

  if (isError || !ad) {
    return (
      <EmptyState
        icon={<UiIcon name="alertCircle" size={48} strokeWidth={1.5} />}
        title="Anzeige nicht gefunden"
        message="Die Anzeigendatei konnte nicht geladen werden oder existiert nicht mehr."
        action={<Button onClick={() => router.push('/ads')}>Zurück zur Übersicht</Button>}
      />
    );
  }

  // Map Ad to form defaults
  const defaults: AdFormData = {
    title: ad.title,
    description: ad.description,
    category: ad.category,
    price: formPriceDefault(ad),
    price_type: ad.price_type,
    shipping_type: ad.shipping_type,
    shipping_options: ad.shipping_options ?? [],
    sell_directly: ad.sell_directly,
    images: resolvedImages ?? ad.images ?? [],
    contact_name: ad.contact?.name ?? '',
    contact_zipcode: ad.contact?.zipcode ?? '',
    contact_location: ad.contact?.location ?? '',
    contact_street: ad.contact?.street ?? '',
    contact_phone: ad.contact?.phone ?? '',
    republication_interval: ad.republication_interval,
    active: ad.active,
    type: ad.type,
    description_prefix: ad.description_prefix ?? '',
    description_suffix: ad.description_suffix ?? '',
    special_attributes: ad.special_attributes
      ? Object.fromEntries(Object.entries(ad.special_attributes).map(([k, v]) => [k, String(v)]))
      : {},
    auto_price_reduction: ad.auto_price_reduction ? {
      enabled: ad.auto_price_reduction.enabled,
      strategy: ad.auto_price_reduction.strategy,
      amount: ad.auto_price_reduction.amount,
      min_price: ad.auto_price_reduction.min_price,
      delay_reposts: ad.auto_price_reduction.delay_reposts ?? 0,
      delay_days: ad.auto_price_reduction.delay_days ?? 0,
      on_update: ad.auto_price_reduction.on_update ?? false,
    } : undefined,
  };

  // Bot-managed fields for display
  const botInfo = {
    id: ad.id,
    created_on: ad.created_on,
    updated_on: ad.updated_on,
    content_hash: ad.content_hash,
    images_hash: ad.images_hash ?? null,
    repost_count: ad.repost_count,
    price_reduction_count: ad.price_reduction_count,
    online_state: ad.online_state ?? null,
    expires_on: ad.expires_on ?? null,
    min_price: ad.auto_price_reduction?.min_price ?? null,
    strategy: ad.auto_price_reduction?.strategy ?? null,
    amount: ad.auto_price_reduction?.amount ?? null,
  };

  return (
    <>
      <AdForm
        key={file}
        showQueueBadge
        defaultValues={defaults}
        legacyShippingCosts={ad.shipping_costs ?? null}
        configDefaults={configData?.ad_defaults ?? {}}
        onSubmit={handleSubmit}
        onPublishAndSave={handlePublish}
        onUpdateAndSave={ad.id ? handleUpdate : undefined}
        isPublishing={isPublishing}
        isUpdating={isUpdating}
        onDelete={handleDelete}
        isSubmitting={updateAd.isPending}
        isEdit
        guardLeave
        adFile={file}
        onDuplicate={handleDuplicate}
        onSaveAsTemplate={() => setTemplateModalOpen(true)}
        botInfo={botInfo}
        botInfoApr={ad.auto_price_reduction ? {
          enabled: ad.auto_price_reduction.enabled,
          strategy: ad.auto_price_reduction.strategy,
          amount: ad.auto_price_reduction.amount,
          min_price: ad.auto_price_reduction.min_price ?? null,
          delay_reposts: ad.auto_price_reduction.delay_reposts ?? null,
        } : null}
        onAdRefetch={refetchAd}
        adIssue={jobId && issue ? { jobId, issue } : undefined}
      />
      <SaveAsTemplateModal
        open={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        adFile={file}
        adTitle={ad.title || ''}
      />
    </>
  );
}
