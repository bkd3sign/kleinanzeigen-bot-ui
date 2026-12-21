'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Modal, Button, Input, LinkButton, Notice, Toggle, ChoiceList, ChoiceItem, ModalSectionLabel, Section, Segmented, SegmentButton, UiIcon, useToast } from '@/components/ui';
import { confirmDeleteLiveAds } from '@/lib/ads/confirmations';
import { isLiveDeletable } from '@/lib/ads/status';
import { encodeAdFilePath } from '@/lib/ads/paths';
import { api } from '@/lib/api/client';
import { sizeDescOf } from '@/lib/shipping';
import { getMinPriceJump, type MinPriceJump } from '@/lib/ads/pricing';
import { buildBulkEditPayload, bulkEditBlocked, bulkEditSummary } from '@/lib/ads/buildBulkEditPayload';
import { getCategoryRules } from '@/lib/ads/category-rules';
import { useCatalog } from '@/hooks/useCatalog';
import type { BulkPriceType, BulkShippingChoice, BulkIntervalPreset, BulkEditOptions } from '@/lib/ads/buildBulkEditPayload';
import type { AdListItem } from '@/types/ad';
import type { SectionIconName } from '@/components/ui/Section/sectionIcons';
import { formatEuro2 } from '@/lib/format-number';
import styles from './AdBulkEditModal.module.scss';

interface AdBulkEditModalProps {
  open: boolean;
  onClose: () => void;
  onClear?: () => void;
  selectedAds: AdListItem[];
}

type PanelId = 'preis' | 'versand' | 'apr' | 'intervall' | 'loeschen';

// Collapsible panel: the editor's section card, open state owned by the modal
function Panel({
  id,
  icon,
  title,
  desc,
  badge,
  isOpen,
  onToggle,
  danger,
  children,
}: {
  id: PanelId;
  icon: SectionIconName;
  title: string;
  desc: string;
  badge?: string;
  isOpen: boolean;
  onToggle: (id: PanelId) => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Section
      variant="form"
      title={title}
      desc={desc}
      icon={icon}
      meta={badge}
      open={isOpen}
      onToggle={() => onToggle(id)}
      danger={danger}
      size="choice"
    >
      {children}
    </Section>
  );
}

const PRICE_ADJUSTMENTS = [-15, -10, -5, +5, +10, +15];

export function AdBulkEditModal({ open, onClose, onClear, selectedAds }: AdBulkEditModalProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [openPanels, setOpenPanels] = useState<Set<PanelId>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const publishedAds = selectedAds.filter((a) => !!a.id);
  // Orphaned listings (gone from KA) cannot be deleted — exclude them and surface the count.
  const deletableAds = publishedAds.filter(isLiveDeletable);
  const skippedCount = publishedAds.length - deletableAds.length;

  // Preis
  const [priceType, setPriceType] = useState<BulkPriceType | null>(null);
  const [priceAdjust, setPriceAdjust] = useState<number | null>(null);
  const [absolutePrice, setAbsolutePrice] = useState<number | null>(null);
  const [absolutePriceInput, setAbsolutePriceInput] = useState('');

  // Versand
  const [shippingChoice, setShippingChoice] = useState<BulkShippingChoice | null>(null);

  // APR
  const [aprEnabled, setAprEnabled] = useState<boolean | null>(null);
  const [aprStrategy, setAprStrategy] = useState<'PERCENTAGE' | 'FIXED' | null>(null);
  const [aprAmountInput, setAprAmountInput] = useState('');
  const [aprAmount, setAprAmount] = useState<number | null>(null);
  const [aprMinPriceInput, setAprMinPriceInput] = useState('');
  const [aprMinPrice, setAprMinPrice] = useState<number | null>(null);

  // Intervall
  const [intervalPreset, setIntervalPreset] = useState<BulkIntervalPreset | null>(null);
  const [customInterval, setCustomInterval] = useState('');

  // Preisanpassung beim Update
  const [updatePriceOnUpdate, setUpdatePriceOnUpdate] = useState<boolean | null>(null);

  // Collapsible list of ads whose price would jump with the entered min_price
  const [showAprJumpAds, setShowAprJumpAds] = useState(false);

  // Ads whose price would jump with the entered min_price. Strategy and amount may be
  // overridden in the same bulk edit: merge them like buildBulkEditPayload does.
  const aprJumpAds = useMemo(() => {
    if (aprMinPrice == null) return [];
    return selectedAds
      .map((ad) => {
        const existing = ad.auto_price_reduction;
        // buildBulkEditPayload merges enabled:true when the user flips APR on in this edit,
        // so evaluate the jump with the merged config even for saved-disabled ads.
        if (!existing?.enabled && aprEnabled !== true) return null;
        const merged = {
          ...existing,
          ...(aprEnabled === true ? { enabled: true } : {}),
          ...(aprStrategy !== null ? { strategy: aprStrategy } : {}),
          ...(aprAmount !== null ? { amount: aprAmount } : {}),
        };
        const jump = getMinPriceJump(
          { price: ad.price, price_reduction_count: ad.price_reduction_count, auto_price_reduction: merged as AdListItem['auto_price_reduction'] },
          aprMinPrice,
        );
        return jump ? { ad, jump } : null;
      })
      .filter((e): e is { ad: AdListItem; jump: MinPriceJump } => e !== null);
  }, [selectedAds, aprMinPrice, aprEnabled, aprStrategy, aprAmount]);


  useEffect(() => {
    if (!open) {
      setOpenPanels(new Set());
      setPriceType(null);
      setPriceAdjust(null);
      setAbsolutePrice(null);
      setAbsolutePriceInput('');
      setShippingChoice(null);
      setAprEnabled(null);
      setAprStrategy(null);
      setAprAmountInput('');
      setAprAmount(null);
      setAprMinPriceInput('');
      setAprMinPrice(null);
      setShowAprJumpAds(false);
      setIntervalPreset(null);
      setCustomInterval('');
      setUpdatePriceOnUpdate(null);
    } else {
      const allAprEnabled = selectedAds.length > 0 &&
        selectedAds.every((a) => a.auto_price_reduction?.enabled === true);
      if (allAprEnabled) setAprEnabled(true);
      const allOnUpdate = selectedAds.length > 0 &&
        selectedAds.every((a) => a.auto_price_reduction?.on_update === true);
      if (allOnUpdate) setUpdatePriceOnUpdate(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]); // selectedAds intentionally excluded — init runs only when modal opens

  const togglePanel = useCallback((id: PanelId) => {
    setOpenPanels((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  const hasAnyChange =
    priceType !== null ||
    priceAdjust !== null ||
    absolutePrice !== null ||
    shippingChoice !== null ||
    aprEnabled !== null ||
    aprStrategy !== null ||
    aprAmount !== null ||
    aprMinPrice !== null ||
    intervalPreset !== null ||
    updatePriceOnUpdate !== null;

  const customIntervalInvalid =
    intervalPreset === 'CUSTOM' &&
    (customInterval.trim() === '' || isNaN(parseInt(customInterval, 10)) || parseInt(customInterval, 10) <= 0);

  const absolutePriceInvalid =
    absolutePriceInput.trim() !== '' &&
    (isNaN(parseFloat(absolutePriceInput)) || parseFloat(absolutePriceInput) < 0);

  const aprAmountInvalid =
    aprAmountInput.trim() !== '' &&
    (isNaN(parseFloat(aprAmountInput)) || parseFloat(aprAmountInput) <= 0);

  const aprMinPriceInvalid =
    aprMinPriceInput.trim() !== '' &&
    (isNaN(parseFloat(aprMinPriceInput)) || parseFloat(aprMinPriceInput) < 0);

  const canSubmit = hasAnyChange && !customIntervalInvalid
    && !absolutePriceInvalid && !aprAmountInvalid && !aprMinPriceInvalid;

  const catalog = useCatalog();

  const handleApply = useCallback(async () => {
    if (!canSubmit) return;

    const opts: BulkEditOptions = { priceType, priceAdjust, absolutePrice, shippingChoice, aprEnabled, aprStrategy, aprAmount, aprMinPrice, intervalPreset, customInterval, updatePriceOnUpdate };

    setIsSubmitting(true);
    try {
      let skipped = 0;
      const skippedWhat = new Set<string>();
      const results = await Promise.allSettled(
        selectedAds.map((ad) => {
          const rules = catalog ? getCategoryRules(catalog, ad.category ?? '') : null;
          const blocked = bulkEditBlocked(opts, rules);
          if (blocked.price || blocked.priceType || blocked.shipping) {
            skipped += 1;
            if (blocked.price || blocked.priceType) skippedWhat.add('Preis');
            if (blocked.shipping) skippedWhat.add('Versand');
          }
          const payload = buildBulkEditPayload(ad, opts, rules);
          if (Object.keys(payload).length === 0) return Promise.resolve('unchanged' as const);
          return api.put(
            `/api/ads/by-file/${encodeAdFilePath(ad.file)}`,
            payload,
          );
        }),
      );

      queryClient.invalidateQueries({ queryKey: ['ads'] });

      const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      const unchanged = results.filter((r) => r.status === 'fulfilled' && r.value === 'unchanged').length;
      const summary = bulkEditSummary({
        total: results.length,
        updated: results.length - rejected.length - unchanged,
        failed: rejected.length,
        skipped,
        skippedWhat: [...skippedWhat],
        firstReason: rejected[0]?.reason instanceof Error ? rejected[0].reason.message : undefined,
      });
      toast(summary.kind, summary.text);
      if (summary.kind !== 'error') onClose();
    } finally {
      setIsSubmitting(false);
    }
  }, [canSubmit, catalog, selectedAds, priceType, priceAdjust, absolutePrice, shippingChoice, aprEnabled, aprStrategy, aprAmount, aprMinPrice, intervalPreset, customInterval, updatePriceOnUpdate, queryClient, toast, onClose]);

  const handleDeleteLive = useCallback(async () => {
    if (deletableAds.length === 0) return;
    const confirmed = await confirmDeleteLiveAds(deletableAds.length, skippedCount);
    if (!confirmed) return;
    setIsDeleting(true);
    try {
      const ids = deletableAds.map((a) => String(a.id)).join(',');
      await api.post('/api/bot/delete', { ads: ids });
      queryClient.invalidateQueries({ queryKey: ['ads'] });
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      toast('success', `${deletableAds.length} Inserat${deletableAds.length !== 1 ? 'e' : ''} gelöscht`);
      onClose();
      onClear?.();
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Fehler beim Löschen');
    } finally {
      setIsDeleting(false);
    }
  }, [deletableAds, skippedCount, queryClient, toast, onClose, onClear]);

  const count = selectedAds.length;

  const priceBadge =
    priceType !== null || priceAdjust !== null || absolutePrice !== null
      ? [
          priceType === 'FIXED' ? 'Festpreis' : priceType === 'NEGOTIABLE' ? 'VB' : priceType === 'GIVE_AWAY' ? 'Gratis' : null,
          priceAdjust !== null ? `${priceAdjust > 0 ? '+' : ''}${priceAdjust}%` : null,
          absolutePrice !== null
            ? formatEuro2(absolutePrice)
            : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined;

  const shippingBadge =
    shippingChoice !== null
      ? ({ PICKUP: 'Abholung', S: 'Klein', M: 'Mittel', L: 'Groß' } as Record<string, string>)[shippingChoice]
      : undefined;

  const aprBadge =
    aprEnabled !== null || updatePriceOnUpdate !== null || aprStrategy !== null || aprAmount !== null || aprMinPrice !== null
      ? [
          aprEnabled !== null
            ? `${updatePriceOnUpdate === true ? '↻ ' : ''}${aprEnabled ? 'Aktiv' : 'Aus'}`
            : updatePriceOnUpdate !== null ? (updatePriceOnUpdate ? '↻' : '↻ Aus') : null,
          aprAmount !== null
            ? aprStrategy === 'PERCENTAGE'
              ? `${aprAmount}%`
              : aprStrategy === 'FIXED'
                ? `${aprAmount}€`
                : String(aprAmount)
            : aprStrategy !== null
              ? aprStrategy === 'PERCENTAGE' ? '%' : '€'
              : null,
          aprMinPrice !== null ? `↓ ${aprMinPrice}€` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined;

  const intervalBadge =
    intervalPreset !== null
      ? intervalPreset === 'CUSTOM'
        ? parseInt(customInterval, 10) > 0
          ? `${customInterval} Tage`
          : 'Individuell'
        : `${intervalPreset} Tage`
      : undefined;


  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={`${count} Anzeige${count > 1 ? 'n' : ''} bearbeiten`}
      description={`Änderungen gelten für ${count === 1 ? 'die ausgewählte Anzeige' : `alle ${count} ausgewählten Anzeigen`}.`}
      icon={
        <UiIcon name="pencil" />
      }
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isSubmitting}>
            Abbrechen
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={handleApply}
            disabled={isSubmitting || !canSubmit}
          >
            {isSubmitting
              ? 'Wird gespeichert…'
              : `${count} Anzeige${count > 1 ? 'n' : ''} speichern`}
          </Button>
        </>
      }
    >
      <div className={styles.grid}>
        {/* Preis */}
        <Panel
          id="preis"
          isOpen={openPanels.has('preis')}
          onToggle={togglePanel}
          badge={priceBadge}
          icon="euro"
          title="Preis & Preistyp"
          desc="Festpreis, Anpassung oder Preistyp setzen"
        >
          {priceType !== 'GIVE_AWAY' && (
            <div>
              <ModalSectionLabel>Preisanpassung</ModalSectionLabel>
              <div className={styles.fieldStack}>
              <Input
                label="Preis (€)"
                type="number"
                min="0"
                step="0.01"
                placeholder="z.B. 5.00"
                value={absolutePriceInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setAbsolutePriceInput(raw);
                  setPriceAdjust(null);
                  const parsed = parseFloat(raw);
                  setAbsolutePrice(!raw.trim() || isNaN(parsed) || parsed < 0 ? null : parsed);
                }}
              />
              <Segmented label="Preisanpassung in Prozent" fill>
                {PRICE_ADJUSTMENTS.map((pct) => (
                  <SegmentButton
                    key={pct}
                    active={priceAdjust === pct && absolutePrice === null}
                    onClick={() => {
                      setAbsolutePriceInput('');
                      setAbsolutePrice(null);
                      setPriceAdjust((v) => (v === pct && absolutePrice === null ? null : pct));
                    }}
                  >
                    {pct > 0 ? `+${pct}%` : `${pct}%`}
                  </SegmentButton>
                ))}
              </Segmented>
              </div>
            </div>
          )}
          <div>
            <ModalSectionLabel>Preistyp</ModalSectionLabel>
            <ChoiceList>
              <ChoiceItem
                active={priceType === 'FIXED'}
                onClick={() => setPriceType((v) => (v === 'FIXED' ? null : 'FIXED'))}
                icon={
                  <UiIcon name="windowTop" />
                }
                title="Festpreis"
                description="Kein Verhandlungsspielraum"
              />
              <ChoiceItem
                active={priceType === 'NEGOTIABLE'}
                onClick={() => setPriceType((v) => (v === 'NEGOTIABLE' ? null : 'NEGOTIABLE'))}
                icon={
                  <UiIcon name="chat" />
                }
                title="Verhandlungsbasis"
                description="Preis ist verhandelbar"
              />
              <ChoiceItem
                active={priceType === 'GIVE_AWAY'}
                onClick={() => {
                  const next = priceType === 'GIVE_AWAY' ? null : 'GIVE_AWAY';
                  if (next === 'GIVE_AWAY') {
                    setAbsolutePriceInput('');
                    setAbsolutePrice(null);
                    setPriceAdjust(null);
                  }
                  setPriceType(next);
                }}
                icon={
                  <UiIcon name="gift" />
                }
                title="Zu verschenken"
                description="Preis wird auf 0 € gesetzt"
              />
            </ChoiceList>
          </div>
        </Panel>

        {/* Versandart & Preis */}
        <Panel
          id="versand"
          isOpen={openPanels.has('versand')}
          onToggle={togglePanel}
          badge={shippingBadge}
          icon="truck"
          title="Versandart & Preis"
          desc="Abholung oder Paketgröße"
        >
          <ChoiceList>
            <ChoiceItem
              active={shippingChoice === 'PICKUP'}
              onClick={() => setShippingChoice((v) => (v === 'PICKUP' ? null : 'PICKUP'))}
              icon={
                <UiIcon name="home" />
              }
              title="Nur Abholung"
              description="Kein Versand, nur persönliche Übergabe"
            />
            <ChoiceItem
              active={shippingChoice === 'S'}
              onClick={() => setShippingChoice((v) => (v === 'S' ? null : 'S'))}
              icon={
                <UiIcon name="mailAlt" />
              }
              title="Klein (S)"
              description={sizeDescOf('S')}
            />
            <ChoiceItem
              active={shippingChoice === 'M'}
              onClick={() => setShippingChoice((v) => (v === 'M' ? null : 'M'))}
              icon={
                <UiIcon name="package" />
              }
              title="Mittel (M)"
              description={sizeDescOf('M')}
            />
            <ChoiceItem
              active={shippingChoice === 'L'}
              onClick={() => setShippingChoice((v) => (v === 'L' ? null : 'L'))}
              icon={
                <UiIcon name="briefcase" />
              }
              title="Groß (L)"
              description={sizeDescOf('L')}
            />
          </ChoiceList>
        </Panel>

        {/* APR */}
        <Panel
          id="apr"
          isOpen={openPanels.has('apr')}
          onToggle={togglePanel}
          badge={aprBadge}
          icon="tag"
          title="Preisreduktion"
          desc="Preisanpassung konfigurieren"
        >
          <ChoiceItem
            as="div"
            active={aprEnabled === true}
            onClick={() => {
              const next = aprEnabled === true ? false : true;
              setAprEnabled(next);
              if (next === false) {
                setUpdatePriceOnUpdate(null);
                setAprStrategy(null);
                setAprAmountInput('');
                setAprAmount(null);
                setAprMinPriceInput('');
                setAprMinPrice(null);
              }
            }}
            icon={
              <UiIcon name="trendingUp" />
            }
            title="APR aktivieren"
            description="Bestehende APR-Einstellungen bleiben erhalten"
            trailing={
              <Toggle
                checked={aprEnabled === true}
                onChange={(checked) => {
                  setAprEnabled(checked);
                  if (!checked) {
                    setUpdatePriceOnUpdate(null);
                    setAprStrategy(null);
                    setAprAmountInput('');
                    setAprAmount(null);
                    setAprMinPriceInput('');
                    setAprMinPrice(null);
                  }
                }}
              />
            }
          />
          {aprEnabled === true && (
          <>
            <div>
              <ModalSectionLabel>Strategie</ModalSectionLabel>
              <Segmented label="Strategie" fill>
                <SegmentButton
                  active={aprStrategy === 'PERCENTAGE'}
                  onClick={() => setAprStrategy((v) => (v === 'PERCENTAGE' ? null : 'PERCENTAGE'))}
                >
                  % Prozent
                </SegmentButton>
                <SegmentButton
                  active={aprStrategy === 'FIXED'}
                  onClick={() => setAprStrategy((v) => (v === 'FIXED' ? null : 'FIXED'))}
                >
                  € Betrag
                </SegmentButton>
              </Segmented>
            </div>
            <div className={styles.aprAmountRow}>
              <Input
                label={`Reduktion${aprStrategy === 'PERCENTAGE' ? ' (%)' : aprStrategy === 'FIXED' ? ' (€)' : ''}`}
                type="number"
                min="0.01"
                step="0.01"
                placeholder="z.B. 5"
                value={aprAmountInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setAprAmountInput(raw);
                  const parsed = parseFloat(raw);
                  setAprAmount(!raw.trim() || isNaN(parsed) || parsed <= 0 ? null : parsed);
                }}
              />
              <Input
                label="Mindestpreis (€)"
                type="number"
                min="0"
                step="0.01"
                placeholder="z.B. 20.00"
                value={aprMinPriceInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setAprMinPriceInput(raw);
                  const parsed = parseFloat(raw);
                  setAprMinPrice(!raw.trim() || isNaN(parsed) || parsed < 0 ? null : parsed);
                }}
              />
            </div>

            {aprJumpAds.length > 0 && (
              <Notice
                tone="warning"
                compact
                extra={(
                  <>
                    <LinkButton
                      tone="muted"
                      className={styles.aprJumpToggle}
                      aria-expanded={showAprJumpAds}
                      onClick={() => setShowAprJumpAds((v) => !v)}
                    >
                      <UiIcon name={showAprJumpAds ? 'chevronUp' : 'chevronDown'} size="xs" />
                      {showAprJumpAds ? 'Anzeigen ausblenden' : 'Anzeigen'}
                    </LinkButton>
                    {showAprJumpAds && (
                      <div className={styles.aprJumpList}>
                        {aprJumpAds.map(({ ad, jump }) => (
                          <div key={ad.file} className={styles.aprJumpRow}>
                            <span className={styles.aprJumpRowTitle}>{ad.title || ad.file}</span>
                            <span className={styles.aprJumpRowPrice}>
                              {formatEuro2(jump.currentPrice)} → {formatEuro2(jump.nextPrice)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              >
                Bei {aprJumpAds.length} von {selectedAds.length}{' '}
                {selectedAds.length === 1 ? 'Anzeige' : 'Anzeigen'}{' '}
                {aprJumpAds.every(({ jump }) => jump.nextPrice < jump.currentPrice)
                  ? <>
                      springt der Preis beim nächsten Repost direkt (statt schrittweise zu sinken),
                      weil der Bot dort Reduktionen nachgezählt hat, die der bisherige Mindestpreis
                      blockierte — z.&nbsp;B. {formatEuro2(aprJumpAds[0].jump.currentPrice)} → {formatEuro2(aprJumpAds[0].jump.nextPrice)}.
                    </>
                  : <>
                      ändert sich der Preis beim nächsten Repost direkt — teils nach oben, weil der
                      neue Mindestpreis über dem aktuellen Preis liegt. Details je Anzeige in der Liste.
                    </>}
              </Notice>
            )}
          </>
          )}
          {aprEnabled === true && (
          <ChoiceItem
            as="div"
            active={updatePriceOnUpdate === true}
            onClick={() => setUpdatePriceOnUpdate((v) => (v === true ? false : true))}
            icon={
              <UiIcon name="refreshPaths" />
            }
            title="Preisanpassung beim Update"
            description="Preis wird bei jedem Update angepasst"
            trailing={
              <Toggle
                checked={updatePriceOnUpdate === true}
                onChange={(checked) => setUpdatePriceOnUpdate(checked)}
              />
            }
          />
          )}
        </Panel>

        {/* Intervall */}
        <Panel
          id="intervall"
          isOpen={openPanels.has('intervall')}
          onToggle={togglePanel}
          badge={intervalBadge}
          icon="clock"
          title="Republication-Intervall"
          desc="Automatisches Intervall in Tagen"
        >
          <ChoiceList>
            <ChoiceItem
              active={intervalPreset === 7}
              onClick={() => setIntervalPreset((v) => (v === 7 ? null : 7))}
              icon={
                <UiIcon name="boltOpen" />
              }
              title="7 Tage"
              description="Wöchentlich · empfohlen für aktive Verkäufer"
            />
            <ChoiceItem
              active={intervalPreset === 14}
              onClick={() => setIntervalPreset((v) => (v === 14 ? null : 14))}
              icon={
                <UiIcon name="refreshCw" />
              }
              title="14 Tage"
              description="Zweiwöchentlich · ausgewogener Rhythmus"
            />
            <ChoiceItem
              active={intervalPreset === 21}
              onClick={() => setIntervalPreset((v) => (v === 21 ? null : 21))}
              icon={
                <UiIcon name="calendar" />
              }
              title="21 Tage"
              description="Alle drei Wochen · moderater Rhythmus"
            />
            <ChoiceItem
              active={intervalPreset === 28}
              onClick={() => setIntervalPreset((v) => (v === 28 ? null : 28))}
              icon={
                <UiIcon name="calendarDots" />
              }
              title="28 Tage"
              description="Monatlich · für wenig Aktivität geeignet"
            />
            <ChoiceItem
              active={intervalPreset === 'CUSTOM'}
              onClick={() => setIntervalPreset((v) => (v === 'CUSTOM' ? null : 'CUSTOM'))}
              icon={
                <UiIcon name="sliders" />
              }
              title="Individuell"
              description="Eigenes Intervall in Tagen festlegen"
            />
          </ChoiceList>
          {intervalPreset === 'CUSTOM' && (
            <Input
              label="Intervall in Tagen"
              type="number"
              min="1"
              step="1"
              placeholder="z.B. 10"
              value={customInterval}
              onChange={(e) => setCustomInterval(e.target.value)}
            />
          )}
        </Panel>

        {/* Danger Zone */}
        <Panel
          id="loeschen"
          isOpen={openPanels.has('loeschen')}
          onToggle={togglePanel}
          danger
          icon="trash"
          title="Danger Zone"
          desc="Inserate dauerhaft auf Kleinanzeigen löschen"
        >
          {deletableAds.length > 0 ? (
            <>
              <p className={styles.dangerZoneDesc}>
                Aus deiner Auswahl können {deletableAds.length} Inserat{deletableAds.length !== 1 ? 'e' : ''} online gelöscht werden.{skippedCount > 0 ? ` ${skippedCount} weitere ${skippedCount === 1 ? 'Anzeige wird' : 'Anzeigen werden'} übersprungen (inaktiv oder nicht mehr online).` : ''} Die Löschung ist unwiderruflich, lokale Entwürfe bleiben erhalten.
              </p>
              <Button variant="dangerSolid" size="sm" onClick={handleDeleteLive} disabled={isDeleting}>
                {isDeleting ? 'Wird gelöscht…' : `${deletableAds.length} Inserat${deletableAds.length !== 1 ? 'e' : ''} löschen`}
              </Button>
            </>
          ) : publishedAds.length > 0 ? (
            <p className={styles.dangerZoneDesc}>
              Alle {publishedAds.length} veröffentlichten Anzeigen der Auswahl sind inaktiv oder nicht mehr online und können nicht live gelöscht werden.
            </p>
          ) : (
            <p className={styles.dangerZoneDesc}>
              Keine veröffentlichten Anzeigen in der Auswahl.
            </p>
          )}
        </Panel>

      </div>
    </Modal>
  );
}
