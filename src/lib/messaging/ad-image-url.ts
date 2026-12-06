// Kleinanzeigen image size rules: $_2 = list thumbnail, $_57 = chat header image.
const SIZE_RULES = { thumb: '$_2', large: '$_57' } as const;

export type AdImageSize = keyof typeof SIZE_RULES;

/** Ad image URL in the requested size, routed through the authenticated image proxy ('' when absent). */
export function adImageUrl(url: string | null | undefined, size: AdImageSize): string {
  if (!url) return '';
  const directUrl = url.replace(/rule=.*$/, `rule=${SIZE_RULES[size]}.JPG`);
  return `/api/messages/image?url=${encodeURIComponent(directUrl)}`;
}
