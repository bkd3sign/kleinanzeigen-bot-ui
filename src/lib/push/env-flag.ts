/** Kill-switch style env flag: `true` or `1`, any case, surrounding spaces ignored. Read at call time (tests flip the env). */
export function isEnvFlagOn(name: string): boolean {
  const v = (process.env[name] ?? '').trim().toLowerCase();
  return v === 'true' || v === '1';
}
