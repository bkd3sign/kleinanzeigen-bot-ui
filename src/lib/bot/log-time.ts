/** Job log timestamp in the bot's Python logging format: local time, `YYYY-MM-DD HH:MM:SS,mmm`. */
export function formatLogTimestamp(d: Date = new Date()): string {
  const p2 = (n: number) => String(n).padStart(2, '0');
  const p3 = (n: number) => String(n).padStart(3, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())},${p3(d.getMilliseconds())}`;
}
