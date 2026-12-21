'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFormContext } from 'react-hook-form';
import { Input, Select, Textarea, Button, Segmented, SegmentButton, Section, FieldHint, Notice } from '@/components/ui';
import type { AiAdHints } from '@/lib/ads/ai-ad-hints';
import type { CatalogStatus } from '@/hooks/useCatalogStatus';
import { CatalogStatusHint } from './CatalogStatusHint';
import { useToast } from '@/components/ui';
import { CategoryPicker } from '../CategoryPicker/CategoryPicker';
import { CategoryAttributesPicker } from './CategoryAttributesPicker';
import { ImageGallery } from '../ImageGallery/ImageGallery';
import { MAX_AD_IMAGES } from '@/lib/images/formats';
import { allCarriersOf, detectSizeGroup, type ShippingSizeId } from '@/lib/shipping';
import { ShippingPicker, type ShippingMode } from './ShippingPicker';
import { formatEuro2 } from '@/lib/format-number';
import type { AiPriceHint } from './AdForm';
import { LockedBadge, withLocked } from './InfoTip';
import type { AdCreateInput } from '@/validation/schemas';
import { checkSellDirectly } from '@/lib/ads/sellDirectly';
import {
  categoryRulePatch, hiddenBuyNowNotice, hiddenPriceNotice, hiddenShippingNotice, hiddenWantedNotice, isBuyNowShown, isPriceShown, isPricelessType, isShippingShown, isWantedAllowed, packagePreselect, packageSizeGroup, priceLabel, priceTypeOptions, shippingTypeOptions, showsPackageSizes,
} from '@/lib/ads/category-rules';
import { useCategoryRules } from '@/hooks/useCategoryRules';
import { useCatalog } from '@/hooks/useCatalog';
import { catalogIssues, categoryNotice } from '@/lib/ads/catalog-check';
import { CatalogNotice } from './CatalogNotice';
import { chipsIfTitleUnchanged, noCategoryToast, sameTitle, suggestCategory, suggestKaChips } from '@/lib/ads/category-suggest';
import { isKaSessionRefused, useKaTypingSuggestions } from '@/hooks/useKaTypingSuggestions';
import { hasUsableKaChips } from '@/lib/ka/usable-chips';
import { CategorySuggestHint, type CategoryHint } from './CategorySuggestHint';
import { loadAdPhotosForAi } from '@/lib/ads/ad-photos-client';
import { KaSuggestionChips } from './KaSuggestionChips';
import type { KaSuggestionChips as KaChips } from '@/lib/ka/suggestions';
import { useAiAvailable } from '@/hooks/useAiAvailable';
import { usePriceComparison } from '@/hooks/usePriceComparison';
import { PriceComparison } from './PriceComparison';
import { categoryLabel } from '@/lib/ads/category-path';
import { takeOverPrice } from '@/lib/ads/price-comparison';
import type { PriceComparison as Comparison } from '@/types/price-comparison';
import type { PriceSuggestion } from '@/types/stats';
import { attrBase, getLabel } from '@/lib/ads/category-attributes';
import { loadedCatalog } from '@/lib/ads/category-attributes-client';
import { planCategoryChange } from '@/lib/ads/category-change';
import { humanizeCategoryValue } from '@/lib/ads/category-path';
import type { AdIssue } from '@/types/bot';
import { AdIssueNotice } from './AdIssueNotice';
import { FeeNotice } from './FeeNotice';
import type { FeeNotice as FeeNoticeData } from '@/lib/ads/fee-rules';
import { feeFooterLine } from '@/lib/ads/ad-warnings';
import styles from './AdForm.module.scss';
import rows from '@/styles/fieldRows.module.scss';

/** Price types of the editor (also the KI draft card, so both offer the same choice). */
export const PRICE_TYPE_OPTIONS = [
  { value: 'FIXED', label: 'Festpreis' },
  { value: 'NEGOTIABLE', label: 'Verhandlungsbasis' },
  { value: 'GIVE_AWAY', label: 'Zu verschenken' },
];

// What an existing ad can have stored, offered or not (NOT_APPLICABLE: downloaded ad of a price-less category).
const STORED_PRICE_TYPES = [...PRICE_TYPE_OPTIONS, { value: 'NOT_APPLICABLE', label: 'Nicht zutreffend' }];

/** What the offline form hands to the section: the state of the category catalog on the device and its own photo block. */
export interface OfflineCapture {
  categories: CatalogStatus;
  photos: ReactNode;
  photoCount: number;
}

interface DetailsSectionProps {
  adFile?: string;
  isEdit?: boolean;
  initialFiles?: File[];
  pendingFilesRef?: React.MutableRefObject<File[]>;
  priceHint?: AiPriceHint;
  onDropHandlerReady?: (handler: (files: File[]) => void) => void;
  onImagesBusyChange?: (busy: boolean) => void;
  lockedFields?: string[];
  defaultSizeGroup?: string;
  legacyShippingCosts?: number | null;
  /** Why the last run skipped this ad (editor opened from the job dialog). */
  adIssue?: { jobId: string; issue: AdIssue };
  /** What the AI generator learned about the category (picker level, Kleinanzeigen chips). */
  categoryHints?: AiAdHints | null;
  /** What the ad costs at Kleinanzeigen (not a full quota); shown above the form. */
  feeNotice?: FeeNoticeData | null;
  /** The ad is online and its category was changed in the form. */
  feeCategoryChange?: boolean;
  /** Any fee of the typed values („Erneut veröffentlichen“ always posts anew): one line under the price. */
  feeFooter?: FeeNoticeData | null;
  /** Templates: empty required attributes are not marked. */
  skipRequiredFields?: boolean;
  /** The offline capture page: no server features (AI, Kleinanzeigen suggestions, price comparison); photos come from the page. */
  offline?: OfflineCapture;
  /** The recommendation stored with the online ad (shown in the price comparison until the live answer is in). */
  storedPriceSuggestion?: PriceSuggestion;
}

// Attribute base name as the bot reports it: color_s__v5 / handy_telekom.color_s → color.
const attrValue = (values: Record<string, string | undefined>, base: string) =>
  Object.entries(values).find(([k]) => attrBase(k) === base)?.[1];

export function DetailsSection({ adFile, isEdit = false, initialFiles, pendingFilesRef, priceHint, onDropHandlerReady, onImagesBusyChange, lockedFields, defaultSizeGroup, legacyShippingCosts, adIssue, categoryHints, feeNotice, feeCategoryChange = false, feeFooter, skipRequiredFields = false, offline, storedPriceSuggestion }: DetailsSectionProps) {
  // Offline form: without the catalog the category cannot be chosen; the draft keeps none and it is picked when adopting.
  const categoriesMissing = offline?.categories === 'missing';
  const isLocked = useCallback((field: string) => lockedFields?.includes(field) ?? false, [lockedFields]);
  const {
    register,
    watch,
    setValue,
    getValues,
    formState: { errors, defaultValues },
  } = useFormContext<AdCreateInput>();
  const { toast } = useToast();

  const adType = watch('type');
  const priceType = watch('price_type');
  const shippingType = watch('shipping_type');
  const category = watch('category') ?? '';
  const description = watch('description') ?? '';
  const images = watch('images') ?? [];
  const shippingOptionsRaw = watch('shipping_options');
  const shippingOptions = useMemo(() => shippingOptionsRaw ?? [], [shippingOptionsRaw]);
  const attrs = watch('special_attributes') ?? {};
  const catalogData = useCatalog();
  const catalogCategoryNotice = useMemo(
    () => (catalogData && category ? categoryNotice(catalogIssues({ category }, catalogData, { template: true })) : null),
    [catalogData, category],
  );

  const [shippingMode, setShippingMode] = useState<ShippingMode>(
    () => detectSizeGroup(shippingOptions),
  );

  const sellDirectly = watch('sell_directly') ?? false;
  const sellDirectlyCheck = useMemo(
    () => checkSellDirectly({ type: adType, shipping_type: shippingType, shipping_options: shippingOptions, price_type: priceType }),
    [adType, shippingType, shippingOptions, priceType],
  );

  // What the category's rule set changes in the form (nothing without one).
  const rules = useCategoryRules(category);
  const priceShown = isPriceShown(rules);
  const priceComparison = usePriceComparison({
    enabled: priceShown && !offline,
    title: watch('title') ?? '',
    category,
    attributes: attrs,
  });
  const wantedAllowed = isWantedAllowed(rules);
  const priceNotice = hiddenPriceNotice(rules, priceType, watch('price'));
  const shippingShown = isShippingShown(rules);
  const shippingNotice = hiddenShippingNotice(rules, shippingType, shippingOptions);
  const buyNowShown = isBuyNowShown(rules);
  const buyNowNotice = hiddenBuyNowNotice(rules, sellDirectly);
  const wantedNotice = hiddenWantedNotice(rules, adType);
  const packageSizesShown = showsPackageSizes(adType);
  const sizeGroup = packageSizeGroup(rules);
  // A stored price type the rule set does not offer stays selectable on an existing ad: opening it must not change it.
  const priceTypes = useMemo(() => {
    const allowed = priceTypeOptions(rules, PRICE_TYPE_OPTIONS);
    const stored = STORED_PRICE_TYPES.find((o) => o.value === priceType);
    return isEdit && stored && !allowed.some((o) => o.value === stored.value) ? [...allowed, stored] : allowed;
  }, [rules, priceType, isEdit]);
  const shippingTypes = useMemo(() => shippingTypeOptions(shippingType), [shippingType]);

  // A new ad never keeps a value its category does not allow (one rule set with the generator, see
  // categoryRulePatch); an existing ad keeps whatever it has stored.
  const priceValue = watch('price');
  useEffect(() => {
    if (isEdit) return;
    const { type, price_type, clearPrice, shipping_type, sell_directly } = categoryRulePatch(rules, { type: adType, price_type: priceType, price: priceValue, shipping_type: shippingType, sell_directly: sellDirectly });
    if (type) setValue('type', type, { shouldDirty: true });
    if (shipping_type) setValue('shipping_type', shipping_type, { shouldDirty: true });
    if (sell_directly === false) setValue('sell_directly', false, { shouldDirty: true });
    if (price_type) setValue('price_type', price_type as AdCreateInput['price_type'], { shouldDirty: true });
    if (clearPrice) setValue('price', isPriceShown(rules) ? NaN : undefined, { shouldDirty: true });
  }, [isEdit, rules, adType, priceType, priceValue, shippingType, sellDirectly, setValue]);

  // The category's package size preselects its size group on a new ad, as soon as the ad is an offer with
  // Versand and has no options; a manual clear afterwards stays (the group counts as applied only once set).
  const appliedSizeGroup = useRef<ShippingSizeId | null>(null);
  useEffect(() => {
    const group = packagePreselect(sizeGroup, { isEdit, type: adType, shippingType, optionCount: shippingOptions.length, applied: appliedSizeGroup.current });
    if (!group) return;
    appliedSizeGroup.current = group;
    setValue('shipping_options', allCarriersOf(group), { shouldDirty: true });
    setShippingMode(group);
  }, [isEdit, sizeGroup, adType, shippingType, shippingOptions.length, setValue]);

  // Reset an invalid direct-buy flag so the form never submits a combination the
  // bot would reject (e.g. after switching price_type to GIVE_AWAY).
  useEffect(() => {
    if (sellDirectly && !sellDirectlyCheck.ok) {
      setValue('sell_directly', false, { shouldDirty: true });
    }
  }, [sellDirectly, sellDirectlyCheck.ok, setValue]);

  // Background AI lookup after the title: the hint under the category field shows the spinner while it
  // runs, the source of the chosen category, or asks the user to pick one (cleared once a category is set).
  const [categoryHint, setCategoryHint] = useState<CategoryHint | null>(null);
  const [suggestedCategory, setSuggestedCategory] = useState<string | null>(null);
  const [kaChips, setKaChips] = useState<KaChips | null>(categoryHints?.ka ?? null);
  // Required fields the AI could not fill: marked „Nicht erkannt“ until the user fills them or changes the category.
  const [notRecognized, setNotRecognized] = useState<string[]>(categoryHints?.missingRequired ?? []);
  // Level the category picker opens at: where a failed AI walk stopped, or a suggestion chip's level.
  const [pickerStart, setPickerStart] = useState<{ at: string; signal: number; focus: boolean }>({ at: '', signal: 0, focus: false });
  // `focus`: the user asked (chip click); an automatic open after an AI result must not take the focus.
  const openPickerAt = useCallback((at: string, focus: boolean) => setPickerStart((p) => ({ at, signal: p.signal + 1, focus })), []);

  const isCategoryEmpty = useCallback(() => {
    const currentAttrs = getValues('special_attributes');
    return !getValues('category') && !(currentAttrs && Object.keys(currentAttrs).length > 0);
  }, [getValues]);

  const { isAiAvailable } = useAiAvailable();
  const suggestSeq = useRef(0);
  const lastSuggestTitle = useRef<string | null>(null);

  // Hints from the AI generator: its chips stay for the title it was run on, and a failed walk opens the picker.
  const hintsHandled = useRef(false);
  useEffect(() => {
    if (hintsHandled.current || !categoryHints) return;
    hintsHandled.current = true;
    lastSuggestTitle.current = getValues('title') ?? null;
    if (categoryHints.reachedPrefix && isCategoryEmpty()) openPickerAt(categoryHints.reachedPrefix, false);
  }, [categoryHints, getValues, isCategoryEmpty, openPickerAt]);

  // Title as it was when the field got focus: a filled ad asks Kleinanzeigen again only for a changed title.
  const titleAtFocus = useRef<string | null>(null);
  // Without a working AI (no key, or its last run failed) Kleinanzeigen's suggestions follow the typing (while its
  // session is usable). With an AI they are asked for on blur together with the AI; after a failed run that blur
  // is a new AI attempt (typing mode only supplies the chips in between).
  const [aiDown, setAiDown] = useState(false);
  const [kaStatus, setKaStatus] = useState<KaChips['status'] | null>(categoryHints?.ka?.status ?? null);
  const typedTitle = useKaTypingSuggestions({
    enabled: !offline && (!isAiAvailable || aiDown) && !isLocked('category') && !isKaSessionRefused(kaStatus),
    title: watch('title') ?? '',
    onAnswer: (ka) => { setKaStatus(ka.status); setKaChips(ka); },
    onClear: () => setKaChips(null),
  });

  const handleTitleBlur = useCallback(async (title: string) => {
    // Chips the typing (or an earlier blur) already asked for are fresh: keep them, ask nothing again.
    const typed = sameTitle(typedTitle.current, title);
    // Chips belong to the title they were asked for.
    if (!sameTitle(lastSuggestTitle.current, title) && !typed) setKaChips(null);
    if (offline || !title.trim() || isLocked('category')) return;
    // Same title as the request already in flight or answered: nothing new to ask.
    if (sameTitle(lastSuggestTitle.current, title)) return;
    // Category or attributes already there: only Kleinanzeigen's suggestions, nothing is applied
    // (the AI never overwrites a chosen category), and only after the title was really changed.
    if (!isCategoryEmpty()) {
      if (sameTitle(titleAtFocus.current, title)) return;
      lastSuggestTitle.current = title;
      if (typed) return;
      typedTitle.current = title;
      const seq = ++suggestSeq.current;
      const ka = await suggestKaChips(title);
      if (seq !== suggestSeq.current || !ka) return;
      setKaStatus(ka.status);
      const fresh = chipsIfTitleUnchanged(ka, title, getValues('title'));
      if (fresh) setKaChips(fresh);
      return;
    }
    lastSuggestTitle.current = title;
    if (typed && !isAiAvailable) return;
    // The pending typing request (if any) must not ask the same title again.
    typedTitle.current = title;
    const seq = ++suggestSeq.current;
    setCategoryHint(isAiAvailable ? { kind: 'loading' } : null);
    // Same pipeline as the AI generator; a saved ad also sends its photos, shrunk in the browser like
    // the generator's. Without an AI key the answer only carries Kleinanzeigen's suggestions (chips)
    // and nothing is applied.
    const photos = isAiAvailable ? await loadAdPhotosForAi(adFile, getValues('images') ?? []) : [];
    const suggestion = await suggestCategory(
      title,
      getValues('description') ?? '',
      () => seq === suggestSeq.current && isCategoryEmpty(),
      undefined,
      photos,
    );
    // A newer blur owns the hint text and the result.
    if (seq !== suggestSeq.current) return;
    setKaStatus(suggestion.ka.status);
    setAiDown(suggestion.kind === 'none' && suggestion.aiError !== null);
    const freshChips = chipsIfTitleUnchanged(suggestion.ka, title, getValues('title'));
    if (freshChips) setKaChips(freshChips);
    if (suggestion.kind === 'none' && isAiAvailable) {
      setCategoryHint({ kind: 'none' });
      const message = noCategoryToast(suggestion);
      if (message) toast('error', message);
      if (suggestion.reachedPrefix) openPickerAt(suggestion.reachedPrefix, false);
    } else {
      setCategoryHint(null);
    }
    if (suggestion.kind !== 'applied') return;
    setCategoryHint({ kind: 'chosen', source: suggestion.source });
    setSuggestedCategory(suggestion.category);
    if (suggestion.notice) toast('error', suggestion.notice);

    if (Object.keys(suggestion.attrs).length > 0) {
      pendingSuggestedAttrs.current = suggestion.attrs;
    }
    setNotRecognized(suggestion.missingRequired);
    setValue('category', suggestion.category, { shouldDirty: true });
  }, [offline, isAiAvailable, isLocked, isCategoryEmpty, setValue, getValues, toast, adFile, openPickerAt, typedTitle]);

  // When category changes by AI suggestion, apply its pending attrs instead of empty; a change by the
  // user keeps the values that fit (changeCategory) and a change from elsewhere starts empty.
  // Track previous category to detect real changes (survives React Strict Mode double-invoke).
  const prevCategoryRef = useRef<string | null>(null);
  const pendingSuggestedAttrs = useRef<Record<string, string> | null>(null);
  // Category whose attributes changeCategory already set (carry-over or undo).
  const carriedCategoryRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevCategoryRef.current;
    prevCategoryRef.current = category;
    // Skip on first run (initialization) and when category hasn't actually changed
    if (prev === null || prev === category) return;
    if (carriedCategoryRef.current === category) {
      carriedCategoryRef.current = null;
      return;
    }
    // One level deeper in the same branch (e.g. a level Kleinanzeigen added): the attributes still apply.
    if (prev && category.startsWith(`${prev}/`)) return;
    const pending = pendingSuggestedAttrs.current;
    pendingSuggestedAttrs.current = null;
    setValue('special_attributes', pending ?? {}, { shouldDirty: true });
  }, [category, setValue]);

  // Category chosen by the user (picker, chips, issue fix): values that exist in the new category and
  // are allowed there stay; the rest is removed, and the category block says so with a way to undo it.
  // The notice belongs to the category it was made for: any other category (next change, undo) hides it.
  const [categoryUndo, setCategoryUndo] = useState<{ category: string; message: string; undo: () => void } | null>(null);

  const changeCategory = useCallback((next: string) => {
    const prev = getValues('category') ?? '';
    const catalog = loadedCatalog();
    const plan = catalog && planCategoryChange(catalog, prev, next, getValues('special_attributes') ?? {});
    setValue('category', next, { shouldDirty: true });
    setNotRecognized([]);
    setCategoryUndo(null);
    if (!plan) return;
    carriedCategoryRef.current = next;
    setValue('special_attributes', plan.values, { shouldDirty: true });
    if (!plan.notice) return;
    setCategoryUndo({
      category: next,
      message: plan.notice,
      undo: () => {
        carriedCategoryRef.current = plan.undo.category;
        setValue('category', plan.undo.category, { shouldDirty: true });
        setValue('special_attributes', plan.undo.values, { shouldDirty: true });
      },
    });
  }, [getValues, setValue]);

  // Last run's rejection, shown at its field only while the saved ad still has the problem.
  const savedCategory = defaultValues?.category ?? '';
  const savedAttrKeys = Object.keys(defaultValues?.special_attributes ?? {});
  const issue = adIssue?.issue;
  const fix = issue?.fix;
  const attributeFix = fix?.kind === 'attribute' ? fix : undefined;
  const categoryFix = fix?.kind === 'category-level' ? fix : undefined;
  const issueAtCategory = issue?.area === 'category' && (!categoryFix || savedCategory === categoryFix.category);
  // A rejected form names its fields; each shows its own message until the user changes that field's value.
  const rejectedFieldList = issue?.area === 'rejected' && attributeFix
    ? attributeFix.fields ?? [{ attribute: attributeFix.attribute, message: issue.cause }]
    : [];
  const rejectedAtField = rejectedFieldList.length > 0;
  const attrChanged = (attribute: string) => attrValue(attrs, attribute) !== attrValue(defaultValues?.special_attributes ?? {}, attribute);
  const openRejections = rejectedFieldList.filter((f) => !attrChanged(f.attribute));
  const issueAtAttributes = !!attributeFix && (rejectedAtField
    || ((issue?.area === 'attribute' || issue?.area === 'condition') && savedAttrKeys.some((k) => attrBase(k) === attributeFix.attribute)));
  // Condition and rejection are over once the user has changed the value (an empty field counts as unchanged).
  const issueValueChanged = rejectedAtField ? openRejections.length === 0 : !!attributeFix && attrChanged(attributeFix.attribute);
  const issueOnTop = !!issue && !issueAtCategory && !issueAtAttributes && issue.area !== 'category'
    && issue.area !== 'attribute' && issue.area !== 'condition';
  const removeIssueAttribute = useCallback(() => {
    if (!attributeFix) return;
    const next = Object.fromEntries(Object.entries(getValues('special_attributes') ?? {}).filter(([k]) => attrBase(k) !== attributeFix.attribute));
    setValue('special_attributes', next, { shouldDirty: true });
  }, [attributeFix, getValues, setValue]);
  const shippingOffFix = fix?.kind === 'shipping-off';
  const savedHoldsShipping = defaultValues?.shipping_type === 'SHIPPING' || (defaultValues?.shipping_options?.length ?? 0) > 0;
  // Resolved once the form no longer holds Versand; the notice only shows while the saved ad still has it.
  const shippingIsOff = shippingType !== 'SHIPPING' && shippingOptions.length === 0;
  // The bot skips the shipping section only for NOT_APPLICABLE, so that is what the fix sets.
  const switchShippingOff = useCallback(() => {
    setValue('shipping_type', 'NOT_APPLICABLE', { shouldDirty: true });
    setValue('shipping_options', [], { shouldDirty: true });
  }, [setValue]);

  // Character counts in the label rows (limits as in the validation schema)
  const titleLength = (watch('title') ?? '').length;

  // Shipping details visible only for SHIPPING type
  const showShipping = shippingType === 'SHIPPING';

  const handleApplyPriceSuggestion = useCallback(() => {
    const price = priceHint?.suggestion ?? priceHint?.market_high;
    if (price != null) {
      setValue('price', price, { shouldDirty: true });
      toast('success', `Preis auf ${price} € gesetzt`);
    }
  }, [priceHint, setValue, toast]);

  const handleApplyComparison = useCallback((comparison: Pick<Comparison, 'recommendedPrice'>) => {
    const taken = takeOverPrice(comparison, getValues('price_type'));
    setValue('price', taken.price, { shouldDirty: true });
    if (taken.priceType) setValue('price_type', taken.priceType, { shouldDirty: true });
    toast('success', `Preis auf ${taken.price} € gesetzt`);
  }, [getValues, setValue, toast]);

  const priceTypeLabel = priceTypes.find((o) => o.value === priceType)?.label;
  const shippingTypeLabel = shippingTypes.find((o) => o.value === shippingType)?.label;
  const photoCount = offline ? offline.photoCount : images.length;
  const basisMeta = [
    `${photoCount} ${photoCount === 1 ? 'Bild' : 'Bilder'}`,
    category ? categoryLabel(category, (id) => catalogData?.categories[id]?.category_name) : null,
  ].filter(Boolean).join(' · ');
  const priceMeta = priceShown
    ? [Number.isFinite(priceValue) ? `${priceValue} €` : null, priceTypeLabel].filter(Boolean).join(' · ')
    : undefined;
  const priceCardShown = priceShown || !!priceNotice || !!feeFooter;

  return (
    <>
    {/* Card 1: type, title, category, attributes, photos, description */}
    <Section
      variant="form"
      title="Basisdaten & Fotos"
      desc="Titel, Kategorie, Zustand, Bilder und Beschreibung."
      icon="document"
      meta={basisMeta}
      defaultCollapsed={false}
      trailExtra={isLocked('type') || isLocked('category') ? <LockedBadge /> : undefined}
    >
      {issue && adIssue && issueOnTop && (!shippingOffFix || savedHoldsShipping) && (
        <AdIssueNotice jobId={adIssue.jobId} cause={issue.cause} area={issue.area} draft={issue.draft} resolved={shippingOffFix && shippingIsOff}>
          {shippingOffFix && (
            <Button type="button" variant="secondary" size="sm" disabled={isLocked('shipping_type')} onClick={switchShippingOff}>
              Versand entfernen
            </Button>
          )}
        </AdIssueNotice>
      )}
      {feeNotice && <FeeNotice notice={feeNotice} categoryChange={feeCategoryChange} />}

      {/* Offer/Wanted toggle */}
      <div>
        <label className={styles.toggleLabel}>{withLocked('Angebot / Gesuch', isLocked('type'))}</label>
        <Segmented label="Angebot / Gesuch">
          <SegmentButton
            active={adType === 'OFFER'}
            onClick={() => setValue('type', 'OFFER', { shouldDirty: true })}
            disabled={isLocked('type')}
          >
            Ich biete
          </SegmentButton>
          {wantedAllowed && (
            <SegmentButton
              active={adType === 'WANTED'}
              onClick={() => setValue('type', 'WANTED', { shouldDirty: true })}
              disabled={isLocked('type')}
            >
              Ich suche
            </SegmentButton>
          )}
        </Segmented>
        <CatalogNotice lines={wantedNotice ? [wantedNotice] : []} />
      </div>

      {/* Title */}
      <Input
        label="Titel"
        placeholder="Was bietest du an?"
        error={errors.title?.message}
        required
        maxLength={65}
        count={{ value: titleLength, max: 65, min: 10 }}
        {...register('title', {
          onBlur: (e) => handleTitleBlur(e.target.value),
        })}
        onFocus={(e) => { titleAtFocus.current = e.target.value; }}
      />
      <FieldHint className={styles.hugField}>
        Tipp: Mit einem aussagekräftigen Titel verkaufst du besser.
      </FieldHint>

      {/* Category */}
      {/* Field, hints and chips */}
      <div className={styles.categoryBlock}>
      <div data-field="category">
        <CategoryPicker
          value={category}
          onChange={changeCategory}
          label={withLocked('Kategorie', isLocked('category'))}
          disabled={isLocked('category') || categoriesMissing}
          startAt={pickerStart.at}
          startAtSignal={pickerStart.signal}
          startAtFocus={pickerStart.focus}
        />
      </div>
      {/* Category gone/too coarse and last run's rejection at the category: one box, not two */}
      {catalogCategoryNotice && !(issue && adIssue && issueAtCategory) && <CatalogNotice lines={[catalogCategoryNotice]} />}
      {categoryUndo?.category === category && (
        <CatalogNotice lines={[categoryUndo.message]} action={{ label: 'Rückgängig', onClick: categoryUndo.undo }} />
      )}
      {issue && adIssue && issueAtCategory && (
        <AdIssueNotice jobId={adIssue.jobId} cause={issue.cause} draft={issue.draft} resolved={category !== savedCategory} intro={catalogCategoryNotice ?? undefined}>
          {categoryFix && categoryFix.offered.length > 0 && (
            <>
              <span>Kleinanzeigen bietet hier an:</span>
              {categoryFix.offered.map((value) => (
                <Button
                  key={value}
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isLocked('category')}
                  title={`${categoryFix.category}/${value}`}
                  onClick={() => changeCategory(`${categoryFix.category}/${value}`)}
                >
                  {humanizeCategoryValue(value)}
                </Button>
              ))}
            </>
          )}
        </AdIssueNotice>
      )}
      {/* Spinner while the AI works, then its source; the failure hint disappears once a category is set */}
      {categoryHint && (categoryHint.kind === 'chosen' ? category === suggestedCategory : !category) && (
        <CategorySuggestHint hint={categoryHint} hasKaChips={hasUsableKaChips(kaChips)} />
      )}
      {kaChips && (
        <KaSuggestionChips
          ka={kaChips}
          category={category}
          disabled={isLocked('category')}
          onPick={changeCategory}
          onOpenLevel={(level) => openPickerAt(level, true)}
        />
      )}
      {offline && <CatalogStatusHint status={offline.categories} />}
      </div>

      {/* Special attributes — smart dropdowns per category (offline without the catalog: nothing to show) */}
      {!categoriesMissing && (
        <CategoryAttributesPicker
          category={category}
          values={attrs}
          notRecognized={notRecognized}
          rejections={openRejections}
          skipRequired={skipRequiredFields}
          markRequired={isEdit || !!offline}
          onChange={(newAttrs) => setValue('special_attributes', newAttrs, { shouldDirty: true })}
        />
      )}
      {issue && adIssue && attributeFix && issueAtAttributes && (
        <AdIssueNotice
          jobId={adIssue.jobId}
          cause={issue.cause}
          draft={issue.draft}
          resolved={issue.area === 'attribute' ? attrValue(attrs, attributeFix.attribute) === undefined : issueValueChanged}
        >
          {attributeFix.observed && attributeFix.observed.length > 0 && <span>Angeboten wird: {attributeFix.observed.join(', ')}</span>}
          {issue.area === 'attribute' && (
            <Button type="button" variant="secondary" size="sm" onClick={removeIssueAttribute}>
              Merkmal „{getLabel(attributeFix.attribute)}“ entfernen
            </Button>
          )}
        </AdIssueNotice>
      )}

      {/* Images (gallery before the description); the offline form brings its own photo block (no server upload there) */}
      {offline ? offline.photos : (
        <>
          <ImageGallery
            images={images}
            adFile={adFile}
            isEdit={isEdit}
            initialFiles={initialFiles}
            pendingFilesRef={pendingFilesRef}
            onChange={(newImages) => setValue('images', newImages, { shouldDirty: true })}
            onDropHandlerReady={onDropHandlerReady}
            onBusyChange={onImagesBusyChange}
          />
          <FieldHint className={styles.hugBlock}>
            Tipp: Bis zu {MAX_AD_IMAGES} Bilder. Drag & Drop zum Sortieren. Klick für Vorschau.
          </FieldHint>
        </>
      )}

      {/* Description */}
      <Textarea
        label="Beschreibung"
        placeholder="Beschreibe dein Angebot so detailliert wie möglich..."
        error={errors.description?.message}
        required
        rows={10}
        maxLength={4000}
        count={{ value: description.length, max: 4000, min: 10 }}
        {...register('description')}
      />
    </Section>

    {/* Card 2: price, price type, fee line, AI hint and Kleinanzeigen's comparison */}
    {priceCardShown && (
    <Section
      variant="form"
      title="Preis & Konditionen"
      desc={offline ? 'Preis und Preistyp.' : 'Preis, Preistyp und Preisvergleich.'}
      icon="euro"
      meta={priceMeta}
      defaultCollapsed={false}
      trailExtra={isLocked('price_type') ? <LockedBadge /> : undefined}
    >
      {/* The category's rule set can hide the price, relabel it or limit the types */}
      {priceNotice && <div className={styles.fieldNotice}><CatalogNotice title="Kein Preis in dieser Kategorie" lines={[priceNotice]} /></div>}
      {priceShown && (
        <div className={rows.pairPrice}>
          <Input
            label={priceLabel(rules)}
            type="number"
            min="0"
            step="1"
            placeholder={isPricelessType(priceType) ? '0' : 'z.B. 45'}
            error={errors.price?.message ?? (categoryHints?.priceMissing && !Number.isFinite(priceValue) ? 'Preis fehlt – bitte angeben' : undefined)}
            required={!isPricelessType(priceType)}
            disabled={isPricelessType(priceType)}
            {...register('price', {
              valueAsNumber: true,
              onChange: (e) => {
                if (parseFloat(e.target.value) === 0) {
                  setValue('price_type', 'GIVE_AWAY', { shouldDirty: true });
                }
              },
            })}
          />
          <Select
            label={withLocked('Preistyp', isLocked('price_type'))}
            options={priceTypes}
            error={errors.price_type?.message}
            disabled={isLocked('price_type')}
            {...register('price_type', {
              onChange: (e) => {
                if (e.target.value === 'GIVE_AWAY') {
                  setValue('price', 0, { shouldDirty: true });
                } else if (priceType === 'GIVE_AWAY') {
                  setValue('price', NaN, { shouldDirty: true });
                }
              },
            })}
          />
        </div>
      )}
      {feeFooter && <FieldHint status tone="warning" className={styles.hugField}>{feeFooterLine(feeFooter)}</FieldHint>}

      {/* Price hint from AI */}
      {priceShown && priceHint && (priceHint.suggestion || priceHint.market_low) && (
        <PriceHintBox priceHint={priceHint} onApply={handleApplyPriceSuggestion} />
      )}

      {/* Kleinanzeigen's comparison of active offers: collapsed until the user opens it */}
      {priceShown && !offline && (
        <PriceComparison
          state={priceComparison}
          categoryLabel={categoryLabel(category, (id) => catalogData?.categories[id]?.category_name)}
          stored={storedPriceSuggestion}
          onApply={handleApplyComparison}
        />
      )}
    </Section>
    )}

    {/* Card 3: shipping type, package size / carriers, direct buy. Categories without Versand (e.g. cars) show no card,
        unless a stored Versandart or direct buy needs a notice. */}
    {(shippingShown || !!shippingNotice || !!buyNowNotice) && (
    <Section
      variant="form"
      title="Versand & Logistik"
      desc="Versandart, Paketgröße und Versanddienstleister."
      icon="truck"
      meta={shippingShown ? shippingTypeLabel : undefined}
      defaultCollapsed={false}
      trailExtra={isLocked('shipping_type') ? <LockedBadge /> : undefined}
    >
      {/* Shipping type: a category without Versand has no field, only the notice for a stored Versandart */}
      {shippingShown ? (
        <Select
          label={withLocked('Versandart', isLocked('shipping_type'))}
          options={shippingTypes}
          error={errors.shipping_type?.message}
          disabled={isLocked('shipping_type')}
          required
          {...register('shipping_type')}
        />
      ) : (
        shippingNotice && <div className={styles.fieldNotice}><CatalogNotice lines={[shippingNotice]} /></div>
      )}

      {/* Shipping size picker / carrier options */}
      {shippingShown && showShipping && packageSizesShown && (
        <>
          {shippingOptions.length === 0 && legacyShippingCosts != null && (
            <Notice tone="warning" role="alert" compact className={styles.groupNotice}>
              Individueller Versand ({formatEuro2(legacyShippingCosts)}) wird von Kleinanzeigen nicht mehr unterstützt. Bitte wähle eine Paketgröße — der alte Versandpreis wird beim Speichern entfernt.
            </Notice>
          )}
          <ShippingPicker
            selectedOptions={shippingOptions}
            onChange={(opts) => setValue('shipping_options', opts, { shouldDirty: true })}
            sellDirectly={sellDirectly}
            onSellDirectlyChange={(val) => setValue('sell_directly', val, { shouldDirty: true })}
            showSellDirectly={buyNowShown}
            sellDirectlyDisabled={!sellDirectlyCheck.ok}
            sellDirectlyHint={sellDirectlyCheck.reason}
            activeMode={shippingMode}
            onModeChange={setShippingMode}
            defaultSizeGroup={defaultSizeGroup}
          />
          {errors.shipping_options?.message && (
            <p className={styles.shippingOptionsError} role="alert">
              {errors.shipping_options.message}
            </p>
          )}
        </>
      )}
      {buyNowNotice && <div className={styles.fieldNotice}><CatalogNotice lines={[buyNowNotice]} /></div>}
    </Section>
    )}
    </>
  );
}

// Price hint sub-component
function PriceHintBox({
  priceHint,
  onApply,
}: {
  priceHint: AiPriceHint;
  onApply: () => void;
}) {
  return (
    <div
      className={styles.priceHint}
      onClick={onApply}
      title="Klick, um den Preisvorschlag zu übernehmen"
    >
      <div className={styles.priceHintTitle}>Preisvorschlag / Orientierung</div>
      <div className={styles.priceHintList}>
        {priceHint.uvp != null && (
          <div className={styles.priceHintRow}>
            <span className={styles.priceHintLabel}>Neupreis (UVP)</span>
            <span className={styles.priceHintValue}>ca. {priceHint.uvp} €</span>
          </div>
        )}
        {priceHint.market_low != null && priceHint.market_high != null && (
          <div className={styles.priceHintRow}>
            <span className={styles.priceHintLabel}>Aktueller Marktwert (gebraucht)</span>
            <span className={styles.priceHintValue}>{priceHint.market_low}–{priceHint.market_high} €</span>
          </div>
        )}
        {priceHint.suggestion != null && (
          <div className={`${styles.priceHintRow} ${styles.priceHintSuggestion}`}>
            <span className={styles.priceHintLabel}>Mein Preisvorschlag</span>
            <span className={`${styles.priceHintValue} ${styles.priceHintSuggestionValue}`}>
              {priceHint.suggestion} €
            </span>
          </div>
        )}
      </div>
      {priceHint.condition_note && (
        <p className={styles.priceHintNote}>{priceHint.condition_note}</p>
      )}
    </div>
  );
}
