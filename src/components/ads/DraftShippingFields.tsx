'use client';

import { useState, type ReactElement } from 'react';
import { ShippingPicker, type ShippingMode } from '@/components/ads/AdForm/ShippingPicker';
import { showsPackageSizes } from '@/lib/ads/category-rules';
import { detectSizeGroup } from '@/lib/shipping';

interface DraftShippingFieldsProps {
  type?: string;
  shippingType?: string;
  options: string[];
  onChange: (options: string[]) => void;
}

const noop = (): void => {};

/**
 * Paketgröße and Versanddienstleister of the ad form, shown for an offer with Versandart „Versand“ only.
 * The size group follows the options; the picked one only holds while none is ticked.
 */
export function DraftShippingFields({ type, shippingType, options, onChange }: DraftShippingFieldsProps): ReactElement | null {
  const [picked, setPicked] = useState<ShippingMode>(null);
  const mode = detectSizeGroup(options) ?? picked;
  if (shippingType !== 'SHIPPING' || !showsPackageSizes(type === 'WANTED' ? 'WANTED' : 'OFFER')) return null;
  return (
    <ShippingPicker
      selectedOptions={options}
      onChange={onChange}
      sellDirectly={false}
      onSellDirectlyChange={noop}
      sellDirectlyDisabled
      sellDirectlyHint=""
      showSellDirectly={false}
      activeMode={mode}
      onModeChange={setPicked}
    />
  );
}
