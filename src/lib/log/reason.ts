/**
 * Fixed reason class of an error (`EACCES`, `404`, `YAMLException`) for log lines.
 * Never the message or any content: parser and network errors quote file content, paths and hostnames.
 */
export function reasonOf(err: unknown): string {
  const e = err as { code?: unknown; status?: unknown; statusCode?: unknown; name?: unknown } | null | undefined;
  if (typeof e?.code === 'string' || typeof e?.code === 'number') return String(e.code);
  if (typeof e?.status === 'string' || typeof e?.status === 'number') return String(e.status);
  if (typeof e?.statusCode === 'number') return String(e.statusCode);
  return typeof e?.name === 'string' ? e.name : 'Error';
}
