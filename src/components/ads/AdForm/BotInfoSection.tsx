'use client';

import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toLocalISO, formatDay } from '@/lib/format-date';
import { formatEuro } from '@/lib/format-number';
import type { AutoPriceReduction } from '@/types/ad';
import { getCurrentPrice } from '@/lib/ads/pricing';
import { getStatusLabel, getStatusVariant, statusTitle, syncStatusStats } from '@/lib/ads/status';
import type { AdStatsEntry } from '@/types/stats';
import type { AdListItem } from '@/types/ad';
import { api } from '@/lib/api/client';
import { Badge, Button, Checkbox, ChoiceItem, ChoiceList, Input, LinkButton, Modal, ModalStack, Section, UiIcon, useToast } from '@/components/ui';
import styles from './AdForm.module.scss';

export interface BotInfoSectionProps {
  botInfo: {
    id?: string | number | null;
    created_on?: string | null;
    updated_on?: string | null;
    content_hash?: string | null;
    images_hash?: string | null;
    repost_count?: number | null;
    price_reduction_count?: number | null;
    online_state?: string | null;
    expires_on?: string | null;
  };
  /** File path relative to the workspace; enables the reset action. */
  file?: string;
  /** Saved price of the ad (base price of the reduction steps). */
  price?: number | null;
  /** Saved APR config of the ad, for the reset consequences; null without one. */
  autoPriceReduction?: AutoPriceReduction | null;
  /** Refetches the ad after a reset (updates the tiles and the form). */
  onResetDone?: () => void;
  /** Controlled reset-modal visibility: shared with the APR warning box in the same form. */
  resetOpen?: boolean;
  onResetOpenChange?: (open: boolean) => void;
}

const BOT_FIELDS: Array<{ label: string; key: keyof BotInfoSectionProps['botInfo'] }> = [
  { label: 'Erstellt am', key: 'created_on' },
  { label: 'Aktualisiert am', key: 'updated_on' },
  { label: 'Läuft ab am', key: 'expires_on' },
  { label: 'Reposts', key: 'repost_count' },
  { label: 'Preisreduktionen', key: 'price_reduction_count' },
  { label: 'Anzeigen-ID', key: 'id' },
  { label: 'Content Hash', key: 'content_hash' },
  { label: 'Bilder-Hash', key: 'images_hash' },
];

const isTimestampField = (key: keyof BotInfoSectionProps['botInfo']) => key === 'created_on' || key === 'updated_on';

const RESET_PHRASE = 'ZURÜCKSETZEN';

/** „Bot-Informationen & Metadaten“ card: one tile per bot-managed field, plus the counter reset. */
export function BotInfoSection({ botInfo, file, price, autoPriceReduction, onResetDone, resetOpen: resetOpenProp, onResetOpenChange }: BotInfoSectionProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const resetOpen = resetOpenProp ?? uncontrolledOpen;
  const setResetOpen = onResetOpenChange ?? setUncontrolledOpen;
  const [resetReposts, setResetReposts] = useState(false);
  const [resetPrice, setResetPrice] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [saving, setSaving] = useState(false);

  const reductions = botInfo.price_reduction_count ?? 0;
  const reposts = botInfo.repost_count ?? 0;
  const canReset = Boolean(file) && (reductions > 0 || reposts > 0);
  const anyChecked = resetReposts || resetPrice;
  const phraseOk = phrase.trim() === RESET_PHRASE;

  const apr = autoPriceReduction?.enabled && autoPriceReduction.amount ? autoPriceReduction : null;
  const currentPrice = price != null && apr && reductions > 0
    ? getCurrentPrice({ price, auto_price_reduction: apr, price_reduction_count: reductions }) ?? price
    : price;
  // After zeroing the count the next publish applies exactly one step from the base price.
  const priceAfterReset = price != null && apr
    ? getCurrentPrice({ price, auto_price_reduction: apr, price_reduction_count: 1 }) ?? price
    : null;
  const priceJumpsUp = priceAfterReset != null && currentPrice != null && priceAfterReset > currentPrice;
  const delayReposts = autoPriceReduction?.delay_reposts ?? 0;

  const openReset = useCallback(() => {
    setResetReposts(false);
    setResetPrice(false);
    setPhrase('');
    setResetOpen(true);
  }, [setResetOpen]);

  const closeReset = useCallback(() => setResetOpen(false), [setResetOpen]);

  const handleReset = useCallback(async () => {
    if (!file || !anyChecked || !phraseOk) return;
    setSaving(true);
    try {
      const res = await api.post<{ message: string }>(`/api/ads/reset-counters/${file.split('/').map(encodeURIComponent).join('/')}`, {
        priceReductions: resetPrice,
        reposts: resetReposts,
      });
      toast('success', res.message);
      setResetOpen(false);
      // Refresh the edit page's data and every list/dashboard that derives prices or counters from it.
      await queryClient.invalidateQueries({ queryKey: ['ad-file', file] });
      await queryClient.invalidateQueries({ queryKey: ['ads'] });
      await queryClient.invalidateQueries({ queryKey: ['ad-stats'] });
      onResetDone?.();
    } catch (err) {
      toast('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  }, [file, anyChecked, phraseOk, resetPrice, resetReposts, toast, onResetDone, queryClient, setResetOpen]);

  // Reuses the central status rules (label, colour, tooltip) with the sync-status fallback entry
  const statusAd = {
    id: botInfo.id != null ? Number(botInfo.id) : undefined,
    active: true,
    online_state: botInfo.online_state ?? undefined,
    expires_on: botInfo.expires_on ?? undefined,
  } as AdListItem;
  const statusFallback: AdStatsEntry | undefined = syncStatusStats(statusAd);
  const statusLabel = statusFallback ? getStatusLabel(statusAd, statusFallback) : null;
  const statusVariant = statusLabel ? getStatusVariant(statusLabel) : undefined;
  const statusText = statusLabel ? statusTitle(statusAd, statusLabel) : undefined;

  return (
    <Section
      variant="form"
      title="Bot-Informationen & Metadaten"
      desc="Zeitstempel, Hashes und Zähler, die der Bot verwaltet."
      icon="chip"
      trailExtra={botInfo.id != null && (
        <Badge variant={statusVariant ?? 'muted'} title={statusText ?? 'Kein sync-status-Lauf für diese Anzeige — Status auf Kleinanzeigen unbekannt'}>{statusLabel ?? 'Status unbekannt'}</Badge>
      )}
      defaultCollapsed
    >
      <div className={styles.botInfoGrid}>
        {BOT_FIELDS.map((field) => {
          const value = botInfo[field.key];
          return (
            <div key={field.key} className={styles.botInfoTile}>
              <span className={styles.botInfoLabel}>{field.label}</span>
              <span className={styles.botInfoValue}>
                {value != null && value !== ''
                  ? field.key === 'expires_on'
                    ? formatDay(value)
                    : isTimestampField(field.key)
                      ? toLocalISO(String(value))
                      : String(value)
                  : '–'}
              </span>
            </div>
          );
        })}
        <div className={styles.botInfoTile}>
          <span className={styles.botInfoLabel}>Zurücksetzen</span>
          <span className={styles.botInfoValue}>
            {canReset
              ? <LinkButton onClick={openReset}>Zähler auf 0 setzen</LinkButton>
              : <span className={styles.botInfoValueMuted}>Nichts zu tun</span>}
          </span>
        </div>
      </div>

      <Modal
        open={resetOpen}
        onClose={closeReset}
        title="Zähler zurücksetzen"
        description="Gilt ab dem nächsten Repost."
        icon={<UiIcon name="refreshCw" size={20} />}
        iconTone="danger"
        footer={(
          <>
            <Button variant="secondary" size="sm" onClick={closeReset}>Abbrechen</Button>
            <Button variant="dangerSolid" size="sm" loading={saving} disabled={!anyChecked || !phraseOk} onClick={handleReset}>
              Zurücksetzen
            </Button>
          </>
        )}
      >
        <ModalStack>
          <ChoiceList>
            <ChoiceItem
              as="div"
              tone="accent"
              media={<span onClick={(e) => e.stopPropagation()}><Checkbox boxSize="lg" checked={resetPrice} disabled={reductions === 0} onChange={(e) => setResetPrice(e.target.checked)} label="" aria-label="Preisreduktionen zurücksetzen" /></span>}
              title="Preisreduktionen zurücksetzen"
              description={reductions > 0
                ? `${reductions} Reduktionen${currentPrice != null ? ` · aktueller Preis ${formatEuro(currentPrice)}` : ''}${priceJumpsUp && priceAfterReset != null ? ` · nächster Repost: ${formatEuro(priceAfterReset)}` : ''}`
                : 'Keine Reduktionen vorhanden'}
              active={resetPrice}
              disabled={reductions === 0}
              onClick={() => setResetPrice((v) => !v)}
            />
            <ChoiceItem
              as="div"
              tone="accent"
              media={<span onClick={(e) => e.stopPropagation()}><Checkbox boxSize="lg" checked={resetReposts} disabled={reposts === 0} onChange={(e) => setResetReposts(e.target.checked)} label="" aria-label="Reposts zurücksetzen" /></span>}
              title="Reposts zurücksetzen"
              description={reposts > 0
                ? `${reposts} Reposts${delayReposts > 0 && resetReposts ? ` · die nächsten ${delayReposts} Reposts ohne Preissenkung` : ''}`
                : 'Keine Reposts vorhanden'}
              active={resetReposts}
              disabled={reposts === 0}
              onClick={() => setResetReposts((v) => !v)}
            />
          </ChoiceList>
          <div className={styles.botInfoResetPhrase}>
            <Input
              flush
              label={`Zur Bestätigung „${RESET_PHRASE}“ eintippen`}
              placeholder={RESET_PHRASE}
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
            />
          </div>
        </ModalStack>
      </Modal>
    </Section>
  );
}
