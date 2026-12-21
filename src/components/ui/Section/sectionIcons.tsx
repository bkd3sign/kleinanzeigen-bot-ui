import type { ReactElement } from 'react';
import { UiIcon, type UiIconName } from '../UiIcon/UiIcon';

export type SectionIconName =
  | 'publish' | 'trash' | 'download' | 'sparkle' | 'browser' | 'diagnose' | 'key' | 'contact' | 'document' | 'refresh' | 'chat'
  | 'bell' | 'device' | 'shield' | 'clock' | 'users' | 'tag' | 'truck' | 'photo' | 'location' | 'euro' | 'chip' | 'database';

/** Section icon tile glyph (Heroicons outline, registered as `outline*` in UiIcon). */
export function SectionIcon({ name }: { name: SectionIconName }): ReactElement {
  const registered = `outline${name.charAt(0).toUpperCase()}${name.slice(1)}` as UiIconName;
  return <UiIcon name={registered} size="lg" strokeWidth={1.8} />;
}
