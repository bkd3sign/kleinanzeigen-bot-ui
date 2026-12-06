'use client';

import { useMemo } from 'react';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { confirmLeave } from '@/lib/navigation/leave-guard';
import { runViewTransition } from '@/lib/pwa/view-transition';

type Method = 'push' | 'replace';
type NavigateArgs = Parameters<AppRouterInstance['push']>;

/**
 * Drop-in for `useRouter`: `push`/`replace` ask the leave guard first, then run inside a view transition that ends
 * once the URL has left the starting page. Same-path navigations (filter query sync) and other origins
 * skip the transition; `back`, `forward`, `refresh` and `prefetch` pass through.
 */
export function useTransitionRouter(): AppRouterInstance {
  const guarded = useGuardedRouter();

  return useMemo(() => {
    const go = (method: Method, args: NavigateArgs) => {
      const target = new URL(String(args[0]), window.location.href);
      if (target.origin !== window.location.origin || target.pathname === window.location.pathname) {
        guarded[method](...args);
        return;
      }
      void confirmLeave().then((leave) => {
        if (!leave) return;
        // The caller usually unmounts with the old page, so its own state cannot tell when the navigation committed:
        // the URL can (Next writes it in the committing render). „Left the starting page“ also ends on a redirect.
        const from = window.location.pathname;
        runViewTransition(
          () => guarded[method](...args),
          () => window.location.pathname !== from,
        );
      });
    };
    return {
      ...guarded,
      push: (...args: NavigateArgs) => go('push', args),
      replace: (...args: NavigateArgs) => go('replace', args),
    };
  }, [guarded]);
}
