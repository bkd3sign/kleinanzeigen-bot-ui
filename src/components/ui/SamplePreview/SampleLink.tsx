import Link from 'next/link';
import type { ComponentProps } from 'react';
import { useInSample } from './SamplePreview';

/**
 * `next/link` that points nowhere inside a sample body: a plain anchor without `href` (nothing to prefetch or follow), keeping
 * the look and the accessible attributes of the real one.
 */
export function SampleLink(props: ComponentProps<typeof Link>) {
  const inSample = useInSample();
  if (!inSample) return <Link {...props} />;
  const { className, style, title, id, children } = props;
  const attributes = Object.fromEntries(Object.entries(props).filter(([key]) => key.startsWith('data-') || key.startsWith('aria-')));
  return <a className={className} style={style} title={title} id={id} {...attributes}>{children}</a>;
}
