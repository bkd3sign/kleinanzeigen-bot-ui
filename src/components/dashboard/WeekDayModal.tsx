'use client';

import { useRouter } from 'next/navigation';
import type { BadgeVariant } from '@/components/ui';
import { ChoiceGroup, ChoiceItem, ChoiceScroll, ChoiceThumb, Modal, PriceTag, UiIcon } from '@/components/ui';
import { adEditHref } from '@/lib/ads/links';
import { adPriceDisplay } from '@/lib/ads/price-display';
import { formatWeekdayLongDayMonth } from '@/lib/format-date';
import { thumbUrl } from '@/lib/images/thumb-url';
import { PLAN_KINDS, type PlanDay, type PlanItem, type PlanKind } from '@/lib/dashboard/week-plan';
import { useSaveData } from '@/hooks/useSaveData';

/** Label and badge colour of each kind of event in the week plan (day boxes and this dialog). */
export const PLAN_KIND_LABELS: Record<PlanKind, { label: string; variant: BadgeVariant }> = {
  repub: { label: 'Neueinstellen', variant: 'success' },
  price: { label: 'Preissenkung', variant: 'warning' },
  expiry: { label: 'Ablauf', variant: 'danger' },
};

const CALENDAR_ICON = <UiIcon name="calendar" size={null} strokeWidth={1.75} />;

/** Price of the row: the new price of a price step (old one struck through), else the ad's current price (original struck when reduced). */
function rowPrice(item: PlanItem) {
  const display = adPriceDisplay(item.ad);
  if (item.step) return { price: item.step.to, was: item.step.from, suffix: display.suffix };
  return display;
}

/** Every ad with an event on one day of the week plan, grouped by kind: photo, title, price; a row opens the ad. */
export function WeekDayModal({ day, onClose }: { day: PlanDay | null; onClose: () => void }) {
  const router = useRouter();
  const saveData = useSaveData();
  const title = day ? formatWeekdayLongDayMonth(day.date) : '';
  return (
    <Modal
      open={day !== null}
      onClose={onClose}
      title={title}
      icon={CALENDAR_ICON}
      description={day ? `${day.items.length} ${day.items.length === 1 ? 'Ereignis' : 'Ereignisse'} an diesem Tag` : undefined}
    >
      {day && (
        <ChoiceScroll>
          {PLAN_KINDS.map((kind) => {
            const items = day.items.filter((item) => item.kind === kind);
            if (items.length === 0) return null;
            return (
              <ChoiceGroup key={kind} label={`${PLAN_KIND_LABELS[kind].label} (${items.length})`}>
                  {items.map((item) => {
                    const { price, was, suffix } = rowPrice(item);
                    return (
                      <ChoiceItem
                        key={`${kind}-${item.ad.file}`}
                        media={<ChoiceThumb src={item.ad.first_image && item.ad.file ? thumbUrl(item.ad.file, item.ad.first_image, saveData) : null} />}
                        title={item.ad.title || 'Unbenannt'}
                        description={item.detail}
                        trailing={<PriceTag variant="column" localized price={price} was={was} suffix={suffix} />}
                        onClick={() => { onClose(); router.push(adEditHref(item.ad.file)); }}
                      />
                    );
                  })}
              </ChoiceGroup>
            );
          })}
        </ChoiceScroll>
      )}
    </Modal>
  );
}
