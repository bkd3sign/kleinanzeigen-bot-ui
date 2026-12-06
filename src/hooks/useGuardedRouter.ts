'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { confirmLeave, isLeaveGuardDirty, rearmLeaveGuard, takeLeaveSentinel } from '@/lib/navigation/leave-guard';

type Method = 'push' | 'replace';
type NavigateArgs = Parameters<AppRouterInstance['push']>;

/**
 * `useRouter` whose `push`/`replace` ask first while a page holds unsaved input (see leave-guard.ts).
 * `refresh`, `back`, `forward` and `prefetch` pass through: back is guarded by the history entry of
 * `useLeaveGuard`, the others leave the page where it is.
 */
export function useGuardedRouter(): AppRouterInstance {
  const router = useRouter();
  return useMemo(() => {
    const go = (method: Method, args: NavigateArgs) => {
      const target = new URL(String(args[0]), window.location.href);
      const samePage = target.origin === window.location.origin && target.pathname === window.location.pathname;
      const sameLocation = samePage && target.search === window.location.search;
      const navigate = () => {
        if (sameLocation) {
          router[method](...args);
          return;
        }
        // Leaving from the guard's own history entry: replace it, otherwise the next Back lands on a ghost of this page.
        router[takeLeaveSentinel() ? 'replace' : method](...args);
        // The page stays mounted (other query only): nothing was discarded, so it keeps guarding its input.
        if (samePage) rearmLeaveGuard(true);
      };
      // The page we are on: nothing is left, nothing to ask (same rule as the link listener).
      if (sameLocation || !isLeaveGuardDirty()) {
        navigate();
        return;
      }
      void confirmLeave().then((leave) => { if (leave) navigate(); });
    };
    return {
      ...router,
      push: (...args: NavigateArgs) => go('push', args),
      replace: (...args: NavigateArgs) => go('replace', args),
    };
  }, [router]);
}
