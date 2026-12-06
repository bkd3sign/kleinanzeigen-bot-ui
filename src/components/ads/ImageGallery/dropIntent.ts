/** dataTransfer type set on gallery tile drags, so drop zones outside the gallery can recognise them. */
export const GALLERY_TILE_DRAG_TYPE = 'application/x-ad-gallery-tile';

export type DropIntent = 'reorder' | 'upload' | 'ignore';

/**
 * What a drop means. A tile drag always reorders: Chromium attaches the dragged <img> as a
 * File, so "has files" alone would re-upload the tile as a new image.
 */
export function getDropIntent(isTileDrag: boolean, fileCount: number): DropIntent {
  if (isTileDrag) return 'reorder';
  return fileCount > 0 ? 'upload' : 'ignore';
}
