'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useForm, FormProvider, type FieldErrors, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { loadedCatalog } from '@/lib/ads/category-attributes-client';
import { categoryRuleErrors, checkedFormValues, getCategoryRules, isPriceShown, isPricelessType } from '@/lib/ads/category-rules';
import { attributeFormErrors, attributesChanged, withPinnedAttributes, withoutGoneAttributes, type StoredAttributes } from '@/lib/ads/attribute-checks';
import { useCategoryRules } from '@/hooks/useCategoryRules';
import { useQuota } from '@/hooks/useQuota';
import { useAdStats } from '@/hooks/useAdStats';
import { quotaFormHint } from '@/lib/ads/quota-bar';
import { useFeeCheck } from '@/hooks/useFeeCheck';
import { useAdFees } from '@/hooks/useAdFees';
import { feeFormState } from '@/lib/ads/ad-warnings';
import { quotaForCategory } from '@/lib/ads/quota-view';
import { adCreateSchema, type AdCreateInput, type AdFormValues } from '@/validation/schemas';
import type { AdIssue } from '@/types/bot';
import { ActionDock, Badge, Button, DockLabel, DropOverlay, PageContainer, PageHeader, SectionToolbar, SectionsControlContext, UiIcon, useToast, type SectionsCommand } from '@/components/ui';
import type { DropdownMenuItem } from '@/components/ui';
import { AdMenuIcon, AD_MENU_ICONS } from '@/components/ads/adMenuIcons';
import { filterImageCandidates, formatRejectMessage } from '@/lib/images/formats';
import { AdStatusPill } from './AdStatusPill';
import { GALLERY_TILE_DRAG_TYPE, getDropIntent } from '@/components/ads/ImageGallery/dropIntent';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { useTransitionRouter as useRouter } from '@/hooks/useTransitionRouter';
import { changedFields } from '@/lib/ads/form-dirty';
import type { LeaveCopy } from '@/lib/navigation/leave-guard';
import { DetailsSection } from './DetailsSection';
import type { AiAdHints } from '@/lib/ads/ai-ad-hints';
import { firstErrorPath, formErrorMessages } from '@/lib/ads/form-errors';
import { LocationContactSection } from './LocationContactSection';
import { AdvancedSection } from './AdvancedSection';
import { PriceReductionSection } from './PriceReductionSection';
import { BotInfoSection, type BotInfoSectionProps } from './BotInfoSection';
import { QueuedBadge } from './QueuedBadge';
import { QuotaFormCard } from './QuotaFormCard';
import styles from './AdForm.module.scss';

const schemaResolver = zodResolver(adCreateSchema);

// The schema plus what the category adds: its rule set (price-less categories need no price type/price; real-estate
// categories need an address, where the config defaults' street and zip code count) and its attributes: typed numbers
// must be numbers on every save; required fields are enforced for new ads and for a changed category/attributes (`stored`), never for templates.
interface AttributeChecks {
  requireFields: boolean;
  /** Category and attributes as loaded; null for a new ad. */
  stored: StoredAttributes | null;
}

export function categoryRulesResolver(defaults: { street?: string; zipcode?: string }, attributes: AttributeChecks): Resolver<AdFormValues, unknown, AdCreateInput> {
  return async (values, context, options) => {
    const catalog = loadedCatalog();
    const rules = catalog ? getCategoryRules(catalog, values.category ?? '') : null;
    const checked = checkedFormValues(values, rules);
    const result = await schemaResolver(checked, context, options);
    const ruleErrors = categoryRuleErrors(rules, checked, defaults);
    const requireFields = attributes.requireFields && (!attributes.stored || attributesChanged(attributes.stored, checked, catalog));
    const attributeErrors = catalog ? attributeFormErrors(checked, catalog, requireFields) : {};
    if (ruleErrors.length === 0 && !attributeErrors.special_attributes && !attributeErrors.shipping_type) return result;
    const errors: FieldErrors<AdFormValues> = { ...('errors' in result ? result.errors : {}) };
    for (const { field, message } of ruleErrors) errors[field] = { type: 'required', message };
    // special_attributes is a record of fields in the form model; its own message sits at the record level.
    if (attributeErrors.special_attributes) errors.special_attributes = { type: 'required', message: attributeErrors.special_attributes } as unknown as FieldErrors<AdFormValues>['special_attributes'];
    if (attributeErrors.shipping_type) errors.shipping_type = { type: 'required', message: attributeErrors.shipping_type };
    return { values: {}, errors };
  };
}

// Data passed from AI generation stored in sessionStorage
export interface AiPriceHint {
  uvp?: number | null;
  market_low?: number | null;
  market_high?: number | null;
  suggestion?: number | null;
  condition_note?: string;
}

export interface AdFormData extends Partial<AdCreateInput> {
  // AI-provided extras not in schema
  price_hint?: AiPriceHint;
  shipping_size?: string;
}

interface AdFormProps {
  defaultValues?: AdFormData;
  /** Legacy individual shipping_costs read from an existing ad — shown read-only
   * as a migration hint; never enters the editable form model. */
  legacyShippingCosts?: number | null;
  initialFiles?: File[];
  pendingFilesRef?: React.MutableRefObject<File[]>;
  onSubmit: (data: AdCreateInput) => Promise<void>;
  onPublishAndSave?: (data: AdCreateInput) => Promise<void>;
  onUpdateAndSave?: (data: AdCreateInput) => Promise<void>;
  isPublishing?: boolean;
  isUpdating?: boolean;
  onDelete?: () => void;
  isSubmitting?: boolean;
  isEdit?: boolean;
  adFile?: string;
  /** Only the ad editor shows the queue state (and polls the queue for it). */
  showQueueBadge?: boolean;
  title?: string;
  onDuplicate?: () => void;
  onSaveAsTemplate?: () => void;
  // Bot-managed fields for edit mode display
  botInfo?: {
    id?: string | number | null;
    created_on?: string | null;
    updated_on?: string | null;
    content_hash?: string | null;
    images_hash?: string | null;
    repost_count?: number | null;
    price_reduction_count?: number | null;
    online_state?: string | null;
    expires_on?: string | null;
    min_price?: number | null;
    strategy?: string | null;
    amount?: number | null;
  };
  /** Saved APR config of the ad, for the counter reset consequences; null without one. */
  botInfoApr?: BotInfoSectionProps['autoPriceReduction'];
  /** Refetches the ad after the counters were reset. */
  onAdRefetch?: () => void;
  configDefaults?: Record<string, unknown>;
  submitLabel?: string;
  deleteLabel?: string;
  lockedFields?: string[];
  templateName?: string;
  /** Templates are incomplete by design: required attributes are not enforced (typed numbers still are). */
  skipRequiredFields?: boolean;
  /** Why the last run skipped this ad (editor opened from the job dialog). */
  adIssue?: { jobId: string; issue: AdIssue };
  /** Category hints the AI generator handed over (picker level, Kleinanzeigen chips). */
  categoryHints?: AiAdHints | null;
  /** Ask before the page is left with unsaved input (new and edit ad pages; templates and other users of the form do not). */
  guardLeave?: boolean;
  /** The form opens with content that exists nowhere else yet (an AI-generated ad): leaving asks until it is saved or discarded. */
  unsavedStart?: boolean;
  /** Where „Verwerfen“ (× in the dock) leads; the leave guard asks first when there are unsaved changes. */
  discardHref?: string;
}

// Clean up fields that don't apply based on current selections
export function cleanupAdData(data: AdCreateInput) {
  // The attributes the category no longer defines go with the user's save (the form only announced them); the values it fixes are written.
  const catalog = loadedCatalog();
  if (catalog) data.special_attributes = withPinnedAttributes({ ...data, special_attributes: withoutGoneAttributes(data, catalog) }, catalog) as AdCreateInput['special_attributes'];
  // Individual shipping_costs is no longer supported by kleinanzeigen.de / the bot.
  // Always drop it so editing a legacy ad migrates it to predefined shipping_options.
  data.shipping_costs = null;
  if (data.shipping_type !== 'SHIPPING') {
    data.shipping_options = null;
    data.sell_directly = false;
  }
  if (data.price_type === 'GIVE_AWAY') {
    data.price = 0;
  } else if (data.price_type === 'NOT_APPLICABLE') {
    // Price-less category: stored without a price (the bot rejects one).
    data.price = undefined;
  }
}

// Human-readable labels for lockable field keys
const LOCKED_FIELD_LABELS: Record<string, string> = {
  category: 'Kategorie',
  price_type: 'Preistyp',
  shipping_type: 'Versandart',
  type: 'Angebotstyp',
  contact: 'Kontaktdaten',
  republication_interval: 'Republizierungsintervall',
  description_prefix: 'Beschreibungs-Prefix',
  description_suffix: 'Beschreibungs-Suffix',
};

// Edit page, only photos changed: they are uploaded and deleted at once, „Verwerfen“ cannot take them back.
const PHOTOS_ONLY_COPY: LeaveCopy = {
  title: 'Nicht gespeicherte Änderungen verwerfen?',
  message: 'Hochgeladene oder gelöschte Fotos bleiben erhalten.',
};

// Photos are converted one after another; saving earlier would leave the unfinished ones out.
const IMAGES_BUSY_HINT = 'Bilder werden noch vorbereitet – Speichern ist gleich möglich.';

export function AdForm({
  defaultValues,
  legacyShippingCosts,
  initialFiles,
  pendingFilesRef,
  onSubmit,
  onPublishAndSave,
  onUpdateAndSave,
  isPublishing = false,
  isUpdating = false,
  onDelete,
  isSubmitting = false,
  isEdit = false,
  adFile,
  showQueueBadge,
  title,
  onDuplicate,
  onSaveAsTemplate,
  botInfo,
  botInfoApr,
  onAdRefetch,
  configDefaults,
  submitLabel = 'Speichern',
  deleteLabel = 'Löschen',
  lockedFields,
  templateName,
  skipRequiredFields = false,
  adIssue,
  categoryHints,
  guardLeave = false,
  unsavedStart = false,
  discardHref = '/ads',
}: AdFormProps) {
  const router = useRouter();
  const { toast } = useToast();
  // Merge config defaults for new ads
  const cfgDefaults = configDefaults ?? {};
  const cfgContact = (cfgDefaults.contact as Record<string, string>) ?? {};

  const methods = useForm<AdFormValues, unknown, AdCreateInput>({
    resolver: categoryRulesResolver(
      { street: cfgContact.street, zipcode: cfgContact.zipcode },
      { requireFields: !skipRequiredFields, stored: isEdit ? { category: defaultValues?.category, special_attributes: defaultValues?.special_attributes } : null },
    ),
    defaultValues: {
      active: true,
      type: 'OFFER',
      price_type: 'NEGOTIABLE',
      shipping_type: 'SHIPPING',
      sell_directly: false,
      republication_interval: 7,
      images: [],
      shipping_options: [],
      special_attributes: {},
      description_prefix: '',
      description_suffix: '',
      // Apply config defaults for new ads
      ...(!isEdit && cfgContact.name ? { contact_name: cfgContact.name } : {}),
      ...(!isEdit && cfgContact.zipcode ? { contact_zipcode: cfgContact.zipcode } : {}),
      ...(!isEdit && cfgContact.location ? { contact_location: cfgContact.location } : {}),
      ...(!isEdit && cfgContact.street ? { contact_street: cfgContact.street } : {}),
      ...(!isEdit && cfgContact.phone ? { contact_phone: cfgContact.phone } : {}),
      ...(!isEdit && cfgDefaults.republication_interval ? { republication_interval: cfgDefaults.republication_interval as number } : {}),
      ...(!isEdit && cfgDefaults.description_prefix ? { description_prefix: cfgDefaults.description_prefix as string } : {}),
      ...(!isEdit && cfgDefaults.description_suffix ? { description_suffix: cfgDefaults.description_suffix as string } : {}),
      ...(!isEdit && cfgDefaults.auto_price_reduction ? { auto_price_reduction: cfgDefaults.auto_price_reduction as AdCreateInput['auto_price_reduction'] } : {}),
      ...(!isEdit && cfgDefaults.price_type ? { price_type: cfgDefaults.price_type as AdCreateInput['price_type'] } : {}),
      ...(!isEdit && cfgDefaults.shipping_type ? { shipping_type: cfgDefaults.shipping_type as AdCreateInput['shipping_type'] } : {}),
      ...(!isEdit && cfgDefaults.type ? { type: cfgDefaults.type as AdCreateInput['type'] } : {}),
      ...defaultValues,
    },
  });

  // Photos still being prepared are not in the form yet, but leaving would drop them: that counts as unsaved input.
  const [imagesBusy, setImagesBusy] = useState(false);
  // „Alle öffnen / schließen“ (same toolbar as the settings): cards follow the command and register for the count
  const [sectionsCommand, setSectionsCommand] = useState<SectionsCommand | null>(null);
  const [sectionCount, setSectionCount] = useState(0);
  // Counter-reset modal: opened from the APR warning box and the BotInfo section alike
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const openResetModal = useCallback(() => setResetModalOpen(true), []);
  const sectionsControl = useMemo(() => ({
    command: sectionsCommand,
    register: () => {
      setSectionCount((n) => n + 1);
      return () => setSectionCount((n) => n - 1);
    },
  }), [sectionsCommand]);
  const setAllSections = (open: boolean) => setSectionsCommand((prev) => ({ open, seq: (prev?.seq ?? 0) + 1 }));
  const imagesBusyRef = useRef(false);
  const handleImagesBusyChange = useCallback((busy: boolean) => {
    imagesBusyRef.current = busy;
    setImagesBusy(busy);
  }, []);

  // Unsaved input: every change the user makes lives in the form model (typed fields, the gallery, category and
  // attributes all set their values with shouldDirty); files chosen but not uploaded yet are the one thing outside it.
  // RHF's isDirty alone also flags untouched fields (unset default, empty input), hence changedFields.
  const { dirtyFields, defaultValues: formDefaults } = methods.formState;
  const changed = changedFields(formDefaults, methods.getValues(), dirtyFields);
  const hasPendingFiles = (pendingFilesRef?.current.length ?? 0) > 0;
  // Photos still being prepared are not saved yet: the „photos stay“ promise would be false for them.
  const photosOnly = isEdit && !hasPendingFiles && !imagesBusy && changed.length > 0 && changed.every((key) => key === 'images');
  useLeaveGuard(guardLeave && (unsavedStart || changed.length > 0 || hasPendingFiles || imagesBusy), photosOnly ? PHOTOS_ONLY_COPY : undefined);

  // A price reduction needs a price: price-less categories and price types without one have no such section.
  const categoryRules = useCategoryRules(methods.watch('category') ?? '');
  const showsPriceReduction = isPriceShown(categoryRules) && !isPricelessType(methods.watch('price_type'));

  // Quota of the chosen category: a hint from 90 % on, at 100 % publish is blocked (never save).
  const { view: quotaView, catalog: quotaCatalog } = useQuota();
  const { data: statsData } = useAdStats();
  const storedPriceSuggestion = isEdit && botInfo?.id != null ? statsData?.ads?.[String(botInfo.id)]?.price_suggestion : undefined;
  const quotaBucket = quotaForCategory(quotaView, quotaCatalog, methods.watch('category'));
  const quotaHint = quotaFormHint(quotaBucket);

  // What the ad costs at Kleinanzeigen (500 ms after category/price, nothing while checking or on failure). A full goods
  // quota is the quota hint's job. Only a form with publish buttons asks: a template never posts anything.
  const feeEnabled = !!onPublishAndSave;
  const formCategory = methods.watch('category') ?? '';
  const rawPrice: unknown = methods.watch('price');
  const formPrice = rawPrice == null || rawPrice === '' ? null : Number(rawPrice);
  const feeAnswer = useFeeCheck({ category: feeEnabled ? formCategory : '', price: Number.isFinite(formPrice) ? formPrice : null, file: adFile });
  const { targets: feeTargets } = useAdFees(feeEnabled);
  const fee = feeFormState({
    enabled: feeEnabled,
    isPublished: isEdit && !!botInfo?.id,
    category: formCategory,
    savedCategory: defaultValues?.category ?? '',
    adFile,
    answer: feeAnswer,
    targets: feeTargets,
  });

  // Global drop zone for images
  const [dragOver, setDragOver] = useState(false);
  const dragCounter = useRef(0);
  const dropHandlerRef = useRef<((files: File[]) => void) | null>(null);

  const handleGlobalDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setDragOver(true);
    }
  }, []);

  const handleGlobalDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setDragOver(false);
    }
  }, []);

  const handleGlobalDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  // Gallery drop zones stop propagation, so handleGlobalDrop never sees their drops; this runs in
  // the capture phase for every drop inside the form and clears the overlay (no dragleave after a drop).
  const resetDragOverlay = useCallback(() => {
    dragCounter.current = 0;
    setDragOver(false);
  }, []);

  const handleGlobalDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    // A gallery tile dragged out of the grid carries the tile image as a File in Chromium: not an upload.
    const isTileDrag = e.dataTransfer.types.includes(GALLERY_TILE_DRAG_TYPE);
    if (getDropIntent(isTileDrag, e.dataTransfer.files.length) !== 'upload') return;
    const { accepted, rejected } = filterImageCandidates(Array.from(e.dataTransfer.files));
    if (rejected.length > 0) toast('error', formatRejectMessage(rejected));
    if (accepted.length > 0 && dropHandlerRef.current) {
      dropHandlerRef.current(accepted);
    }
  }, [toast]);

  const onFormError = useCallback((errors: FieldErrors<AdCreateInput>) => {
    const messages = formErrorMessages(errors);
    if (messages.length) {
      toast('error', messages.join(' · '));
    }
    // Scroll to and focus the first invalid field, expanding collapsed sections if needed
    const firstKey = firstErrorPath(errors);
    if (firstKey) {
      const el = document.querySelector<HTMLElement>(`[name="${firstKey}"], [data-field="${firstKey}"]`);
      if (el) {
        // Form sections fold their body with `inert`: open every folded section around the field via its own header
        const foldedBodies: Element[] = [];
        for (let node = el.closest('[inert]'); node; node = node.parentElement?.closest('[inert]') ?? null) foldedBodies.push(node);
        const hiddenBody = foldedBodies[0];
        if (hiddenBody) {
          for (const body of foldedBodies) {
            const header = body.id ? document.querySelector<HTMLButtonElement>(`button[aria-controls="${body.id}"]`) : null;
            header?.click();
          }
          // Wait for re-render, then scroll
          requestAnimationFrame(() => {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            requestAnimationFrame(() => { if (typeof el.focus === 'function') el.focus(); });
          });
        } else {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          requestAnimationFrame(() => { if (typeof el.focus === 'function') el.focus(); });
        }
      }
    }
  }, [toast]);

  // Photos still being normalized are not in the form yet: saving now would drop them silently.
  const guardImagesBusy = useCallback((): boolean => {
    if (!imagesBusyRef.current) return false;
    toast('info', IMAGES_BUSY_HINT);
    return true;
  }, [toast]);

  const handleSubmit = useCallback(
    async (data: AdCreateInput) => {
      if (guardImagesBusy()) return;
      cleanupAdData(data);
      await onSubmit(data);
    },
    [onSubmit, guardImagesBusy],
  );

  const handlePublish = useCallback(
    async (data: AdCreateInput) => {
      if (!onPublishAndSave || guardImagesBusy()) return;
      cleanupAdData(data);
      await onPublishAndSave(data);
    },
    [onPublishAndSave, guardImagesBusy],
  );

  const handleUpdate = useCallback(
    async (data: AdCreateInput) => {
      if (!onUpdateAndSave || guardImagesBusy()) return;
      cleanupAdData(data);
      await onUpdateAndSave(data);
    },
    [onUpdateAndSave, guardImagesBusy],
  );

  // Same headline on new and edit; callers like templates can still pass their own
  const headerTitle = title ?? 'Inserat bearbeiten';
  const publishLabel = botInfo?.id ? 'Erneut veröffentlichen' : 'Veröffentlichen';
  const dockIcon = (name: keyof typeof AD_MENU_ICONS) => <AdMenuIcon paths={AD_MENU_ICONS[name]} />;
  const dockPending = imagesBusy || hasPendingFiles || changed.length > 0;
  // ⋯ menu of the dock (user decision: only publish + save stay visible)
  const dockMenuItems: DropdownMenuItem[] = [];
  if (isEdit && onDuplicate) dockMenuItems.push({ label: 'Duplizieren', icon: dockIcon('Duplizieren'), onClick: onDuplicate });
  if (isEdit && onSaveAsTemplate) dockMenuItems.push({ label: 'Als Vorlage speichern', icon: dockIcon('Vorlage'), onClick: onSaveAsTemplate });
  if (onUpdateAndSave && !imagesBusy) {
    dockMenuItems.push({ label: 'Aktualisieren', icon: dockIcon('Aktualisieren'), onClick: () => { void methods.handleSubmit(handleUpdate, onFormError)(); } });
  }

  return (
    <PageContainer
      width="subpage"
      className={styles.adForm}
      onDragEnter={handleGlobalDragEnter}
      onDragLeave={handleGlobalDragLeave}
      onDragOver={handleGlobalDragOver}
      onDrop={handleGlobalDrop}
      onDropCapture={resetDragOverlay}
    >
      {dragOver && <DropOverlay />}
      <PageHeader
        eyebrow={isEdit ? 'Anzeigen-Editor · Bearbeiten' : 'Anzeigen-Editor · Neu'}
        title={headerTitle}
        subtitle={title ? undefined : 'Basisdaten, Preise, Versandlogistik und automatische Republizierung verwalten.'}
        actions={
          <>
            {showQueueBadge && <QueuedBadge file={adFile} />}
            <AdStatusPill
              active={methods.watch('active') ?? true}
              onChange={(next) => methods.setValue('active', next, { shouldDirty: true })}
            />
          </>
        }
      />

      {/* Locked fields banner from template */}
      {lockedFields && lockedFields.length > 0 && (
        <div className={styles.lockedBanner}>
          <div className={styles.lockedBannerHeader}>
            <UiIcon name="lock" size={14} />
            {templateName
              ? <>Vorlage: <strong>{templateName}</strong> · {lockedFields.length} gesperrte Felder</>
              : <>{lockedFields.length} gesperrte Felder aus Vorlage</>
            }
          </div>
          <div className={styles.lockedBannerFields}>
            {lockedFields.map((f) => (
              <Badge key={f} variant="info">{LOCKED_FIELD_LABELS[f] ?? f}</Badge>
            ))}
          </div>
        </div>
      )}

      <SectionToolbar
        count={sectionCount}
        note={isEdit ? 'Gilt für diese Anzeige' : 'Neue Anzeige'}
        onOpenAll={() => setAllSections(true)}
        onCloseAll={() => setAllSections(false)}
      />

      <FormProvider {...methods}>
        <SectionsControlContext.Provider value={sectionsControl}>
        <form className={styles.form} onSubmit={methods.handleSubmit(handleSubmit, onFormError)}>
          {/* Cards 1–3: Basisdaten & Fotos, Preis & Konditionen, Versand & Logistik */}
          <DetailsSection
            adFile={adFile}
            isEdit={isEdit}
            initialFiles={initialFiles}
            pendingFilesRef={pendingFilesRef}
            priceHint={defaultValues?.price_hint}
            onDropHandlerReady={(handler) => { dropHandlerRef.current = handler; }}
            lockedFields={lockedFields}
            defaultSizeGroup={defaultValues?.shipping_size}
            legacyShippingCosts={legacyShippingCosts}
            adIssue={adIssue}
            onImagesBusyChange={handleImagesBusyChange}
            categoryHints={categoryHints}
            feeNotice={fee.notice}
            feeCategoryChange={fee.categoryChange}
            feeFooter={fee.footer}
            skipRequiredFields={skipRequiredFields}
            storedPriceSuggestion={storedPriceSuggestion}
          />

          {/* Card 4: Standort & Kontakt (collapsed for new ads and for edits that already have the data) */}
          <LocationContactSection
            defaultCollapsed={!isEdit || !!((methods.getValues('contact_zipcode') || methods.getValues('contact_location')) && methods.getValues('contact_name'))}
            locked={lockedFields?.includes('contact')}
          />

          {/* Card 5: Prefix & Suffix (collapsed unless a template locks them) */}
          <AdvancedSection lockedFields={lockedFields} />

          {/* Card 6: Republication & APR (collapsed if not enabled) */}
          {showsPriceReduction && <PriceReductionSection botInfo={botInfo} onOpenReset={openResetModal} />}
          {!showsPriceReduction && methods.watch('auto_price_reduction.enabled') && (
            <div className={styles.stackNote}>Die automatische Preisreduktion braucht einen Preis und wird beim Speichern ausgeschaltet.</div>
          )}

          {/* Card 7: Bot-Informationen & Metadaten (edit only, collapsed) */}
          {isEdit && botInfo && <BotInfoSection botInfo={botInfo} file={adFile} price={defaultValues?.price ?? null} autoPriceReduction={botInfoApr} onResetDone={onAdRefetch} resetOpen={resetModalOpen} onResetOpenChange={setResetModalOpen} />}

          {onPublishAndSave && quotaHint && quotaBucket && <QuotaFormCard bucket={quotaBucket} hint={quotaHint} />}
          {imagesBusy && <p className={styles.stackNote} role="status">{IMAGES_BUSY_HINT}</p>}

          {/* Floating action dock, same order as the selection dock on /ads: the two main actions, ⋯ with the rest,
              delete, × last */}
          <ActionDock
            // „Aktualisieren“ lives in ⋯ without its own spinner: the status line reports the running update
            status={isUpdating ? 'Wird aktualisiert…' : dockPending ? (imagesBusy ? 'Bilder in Arbeit' : 'Nicht gespeichert') : 'Gespeichert'}
            tone={isUpdating || dockPending ? 'pending' : 'ok'}
            moreItems={dockMenuItems}
            moreDisabled={isSubmitting || isPublishing || isUpdating}
            trailing={onDelete && (
              <Button
                type="button"
                variant="darkDanger"
                size="sm"
                onClick={onDelete}
                disabled={isSubmitting || isPublishing || isUpdating}
                aria-label={deleteLabel}
                title={deleteLabel}
              >
                {dockIcon('Löschen')}
                <DockLabel>{deleteLabel}</DockLabel>
              </Button>
            )}
            closeLabel="Verwerfen"
            onClose={() => router.push(discardHref)}
          >
            {onPublishAndSave && (
              <Button
                type="button"
                variant="darkPrimary"
                size="sm"
                loading={isPublishing}
                disabled={isSubmitting || isPublishing || isUpdating || imagesBusy}
                // At the limit the publish button only looks disabled: a tap saves and opens the limit-reached dialog
                // (touch has no hover for the tooltip); the save button stays untouched.
                aria-disabled={quotaHint?.blocked || undefined}
                aria-label={publishLabel}
                title={quotaHint?.blocked ? quotaHint.text : publishLabel}
                onClick={methods.handleSubmit(handlePublish, onFormError)}
              >
                {!isPublishing && dockIcon('Veröffentlichen')}
                <DockLabel>{publishLabel}</DockLabel>
              </Button>
            )}
            <Button
              type="submit"
              variant={onPublishAndSave ? 'darkSecondary' : 'darkPrimary'}
              size="sm"
              loading={isSubmitting}
              disabled={isSubmitting || isPublishing || isUpdating || imagesBusy}
              aria-label={submitLabel}
              title={submitLabel}
            >
              {!isSubmitting && dockIcon('Vorlage')}
              <DockLabel>{submitLabel}</DockLabel>
            </Button>
          </ActionDock>
        </form>
        </SectionsControlContext.Provider>
      </FormProvider>
    </PageContainer>
  );
}
