'use client';

import Link from 'next/link';
import type { ComponentProps, MouseEvent } from 'react';
import { useTransitionRouter } from '@/hooks/useTransitionRouter';

type AppLinkProps = ComponentProps<typeof Link>;

function hrefToString(href: AppLinkProps['href']): string {
  if (typeof href === 'string') return href;
  return `${href.pathname ?? ''}${href.search ?? ''}${href.hash ?? ''}`;
}

/**
 * `next/link` that navigates through the transition router. `data-app-link` tells the leave guard's link listener
 * to stay out of it (the router asks once). Modified clicks, new-tab and download links keep the browser's behavior.
 */
export function AppLink({ onClick, href, replace, scroll, target, download, ...rest }: AppLinkProps) {
  const router = useTransitionRouter();

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if ((target && target !== '_self') || download !== undefined) return;
    const url = hrefToString(href);
    if (new URL(url, window.location.href).origin !== window.location.origin) return;
    e.preventDefault();
    const options = scroll === undefined ? undefined : { scroll };
    if (replace) router.replace(url, options);
    else router.push(url, options);
  };

  return <Link {...rest} href={href} replace={replace} scroll={scroll} target={target} download={download} data-app-link="" onClick={handleClick} />;
}
