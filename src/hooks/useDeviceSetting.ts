'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { readDevice, subscribeDevice, writeDevice } from '@/lib/device-setting';

/** How a value is kept in its localStorage text. */
export interface DeviceCodec<T> {
  parse(raw: string): T | undefined;
  serialize(value: T): string;
}

const jsonCodec: DeviceCodec<unknown> = {
  parse: (raw) => {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  },
  serialize: (value) => JSON.stringify(value),
};

/**
 * A value that belongs to this device only (list view, filters, columns). `fallback` answers while nothing valid is
 * stored and on the server render; `set(null)` forgets the stored value.
 */
export function useDeviceSetting<T>(
  key: string,
  fallback: T,
  codec: DeviceCodec<T> = jsonCodec as DeviceCodec<T>,
): [T, (value: T | null) => void] {
  const raw = useSyncExternalStore(subscribeDevice, () => readDevice(key), () => null);
  const parsed = raw === null ? undefined : codec.parse(raw);
  const set = useCallback((value: T | null) => writeDevice(key, value === null ? null : codec.serialize(value)), [key, codec]);
  return [parsed === undefined ? fallback : parsed, set];
}
