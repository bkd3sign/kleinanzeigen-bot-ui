/**
 * Encode a workspace-relative ad file path for an `/api/ads/by-file/...` or `/api/ads/duplicate/...` URL: each segment is encoded
 * individually, so slashes stay separators while special characters (spaces, umlauts, `#`, `?`, …) are escaped.
 */
export function encodeAdFilePath(file: string): string {
  return file.split('/').map(encodeURIComponent).join('/');
}
