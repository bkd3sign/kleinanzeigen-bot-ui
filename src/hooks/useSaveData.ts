'use client';

import { useSyncExternalStore } from 'react';

interface NetworkInformationLike extends EventTarget {
  saveData?: boolean;
}

function getConnection(): NetworkInformationLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
}

function subscribe(onChange: () => void): () => void {
  const connection = getConnection();
  connection?.addEventListener('change', onChange);
  return () => connection?.removeEventListener('change', onChange);
}

const getSnapshot = (): boolean => getConnection()?.saveData === true;
const getServerSnapshot = (): boolean => false;

/** True when the browser asks for reduced data use (Chromium `navigator.connection.saveData`). */
export function useSaveData(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
