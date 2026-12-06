import { flushSync } from 'react-dom';

/**
 * Page transitions on the stable React build: an App-Router navigation (or an in-page state change) runs inside
 * `document.startViewTransition`. The page-transition CSS is scoped to `html[data-vt="page"]` (animations.css), so it
 * never collides with the theme switch's circle reveal; the attribute is removed again when the transition has finished.
 */

const POLL_MS = 16;

/** One transition at a time: a second `startViewTransition` would skip the first (and a theme switch the page's). */
let active = false;

type Direction = 'forward' | 'back';

export function canViewTransition(): boolean {
  if (typeof document === 'undefined' || !('startViewTransition' in document)) return false;
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A page transition is running (the theme switch then changes the theme without its own transition). */
export function isViewTransitionActive(): boolean {
  return active;
}

function end(): void {
  active = false;
  const root = document.documentElement;
  delete root.dataset.vt;
  delete root.dataset.vtDirection;
}

function start(callback: () => void | Promise<void>, direction?: Direction): void {
  active = true;
  const root = document.documentElement;
  root.dataset.vt = 'page';
  if (direction) root.dataset.vtDirection = direction;
  try {
    const transition = document.startViewTransition(callback);
    void transition.finished.then(end, end);
  } catch {
    end();
    void callback();
  }
}

/**
 * Run `navigate` inside a view transition. The new page is captured once `isDone()` turns true (the router hook feeds it from
 * `window.location.pathname`, as `router.push` resolves before the new page has rendered) or after `timeoutMs`. Without support,
 * under reduced motion, or while another transition runs: just `navigate()`.
 */
export function runViewTransition(navigate: () => void, isDone: () => boolean, timeoutMs = 800): void {
  if (!canViewTransition() || active) {
    navigate();
    return;
  }
  start(
    () =>
      new Promise<void>((resolve) => {
        let timer = 0;
        let timeout = 0;
        const finish = () => {
          window.clearInterval(timer);
          window.clearTimeout(timeout);
          resolve();
        };
        navigate();
        if (isDone()) {
          finish();
          return;
        }
        timer = window.setInterval(() => { if (isDone()) finish(); }, POLL_MS);
        timeout = window.setTimeout(finish, timeoutMs);
      }),
  );
}

/** In-page state change (messages list ↔ conversation): `update` is applied synchronously inside the transition. */
export function runStateTransition(update: () => void, direction: Direction = 'forward'): void {
  if (!canViewTransition() || active) {
    update();
    return;
  }
  start(() => { flushSync(update); }, direction);
}
