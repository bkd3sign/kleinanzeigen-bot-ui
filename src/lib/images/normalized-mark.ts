// Files the normalizer already produced (or that are in upload form for another reason, e.g. a camera shot):
// the AI → form hand-off passes them through instead of decoding and re-encoding them a second time.
const normalizedOutputs = new WeakSet<File>();

/** Declare a file already in upload form (scaled to UPLOAD_MAX_EDGE, JPEG, no metadata). */
export function markNormalized(file: File): File {
  normalizedOutputs.add(file);
  return file;
}

export function isMarkedNormalized(file: File): boolean {
  return normalizedOutputs.has(file);
}
