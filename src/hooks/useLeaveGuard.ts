'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import {
  confirmLeave,
  isLeaveGuardDirty,
  isLeaveSentinelOnTop,
  onLeaveRearm,
  registerLeaveGuard,
  setLeaveSentinel,
  type LeaveCopy,
} from '@/lib/navigation/leave-guard';

/** Marks the history entry this hook pushed. */
const SENTINEL_KEY = '__kbLeaveGuard';

/**
 * Registers the page with the leave guard and, while dirty, covers every way out: reload/tab close (`beforeunload`), plain
 * same-origin links (captured; `data-app-link` links push through the guarded router) and browser/system back (one
 * sentinel history entry; `popstate` asks, then goes back past it or re-pushes it). `copy` replaces the prompt text.
 */
export function useLeaveGuard(isDirty: boolean, copy?: LeaveCopy): void {
  const router = useGuardedRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;
  const copyRef = useRef(copy);
  copyRef.current = copy;
  const unmounting = useRef(false);

  useEffect(() => registerLeaveGuard(() => dirtyRef.current, () => copyRef.current), []);

  // Declared before the dirty effect: its cleanup runs first on unmount and tells the dirty effect to keep the history alone.
  useEffect(() => {
    unmounting.current = false;
    return () => { unmounting.current = true; };
  }, []);

  // A same-page navigation after „Verwerfen“ replaced our history entry and re-armed the guard. When its new
  // location has committed and this page is still mounted and dirty, put the entry back so system back asks
  // again. A form that the navigation unmounts (edit A → edit B) never runs this effect: no ghost entry.
  const rearmPending = useRef(false);
  useEffect(() => onLeaveRearm(() => { rearmPending.current = true; }), []);
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => {
    if (!rearmPending.current) return;
    rearmPending.current = false;
    if (dirtyRef.current && !isLeaveSentinelOnTop()) pushSentinel();
  }, [pathname, search]);

  useEffect(() => {
    if (!isDirty) return;

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isLeaveGuardDirty()) return;
      e.preventDefault();
      e.returnValue = '';
    };

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as Element | null)?.closest?.('a[href]');
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('data-app-link') || anchor.hasAttribute('download')) return;
      if (anchor.target && anchor.target !== '_self') return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // Same page (or only another anchor on it): nothing is left.
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!isLeaveGuardDirty()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void confirmLeave().then((leave) => {
        if (leave) routerRef.current.push(url.pathname + url.search + url.hash);
      });
    };

    const onPopState = () => {
      // Only the pop off our own entry counts; landing on the sentinel (forward) or any other entry is not ours.
      if (!isLeaveSentinelOnTop() || (window.history.state as Record<string, unknown> | null)?.[SENTINEL_KEY]) return;
      setLeaveSentinel(false);
      if (!isLeaveGuardDirty()) return;
      void confirmLeave().then((leave) => {
        if (leave) {
          window.history.back();
        } else {
          pushSentinel();
        }
      });
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPopState);
    if (!isLeaveSentinelOnTop()) pushSentinel();

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPopState);
      // The form is clean again but the page stays: drop our entry so Back is not needed twice.
      if (!unmounting.current && isLeaveSentinelOnTop()) {
        setLeaveSentinel(false);
        window.history.back();
      }
    };
  }, [isDirty]);
}

/** Push a copy of the current entry (the App Router's own state is carried over by its patched pushState). */
function pushSentinel(): void {
  window.history.pushState({ [SENTINEL_KEY]: true }, '');
  setLeaveSentinel(true);
}
