'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAdStats } from '@/hooks/useAdStats';

/** A finished background sync changed the online ids and states: the ad list is reloaded once it ends. */
export function useReloadAdsAfterSync(): void {
  const { data } = useAdStats();
  const queryClient = useQueryClient();
  const syncing = data?.syncing === true;
  const wasSyncing = useRef(false);

  useEffect(() => {
    if (syncing) {
      wasSyncing.current = true;
    } else if (wasSyncing.current) {
      wasSyncing.current = false;
      queryClient.invalidateQueries({ queryKey: ['ads'] });
    }
  }, [syncing, queryClient]);
}
