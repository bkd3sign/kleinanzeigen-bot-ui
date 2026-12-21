/** One repost: the ad `from` was published again as `to`; `round` counts reposts of the chain (1 = first). */
export interface AdEvent {
  at: string;
  from: number;
  to: number;
  round: number;
}

export interface ChainIndex {
  /** First id of the chain an id belongs to (the id itself when it was never reposted or a repost). */
  chainOf(id: number): number;
  /** Number of reposts before this id: 0 for the first id of a chain. */
  roundOf(id: number): number;
  /** Ids of the chain in repost order. */
  idsOf(chain: number): number[];
}

/** Chains from the stored events; an id without a known mapping stands alone (never guessed from titles). */
export function chainIndex(events: readonly AdEvent[]): ChainIndex {
  const parent = new Map<number, number>();
  const children = new Map<number, number[]>();
  for (const e of [...events].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) {
    if (e.from === e.to || parent.has(e.to)) continue;
    parent.set(e.to, e.from);
    children.set(e.from, [...(children.get(e.from) ?? []), e.to]);
  }
  const climb = (id: number): { root: number; depth: number } => {
    let root = id;
    let depth = 0;
    const seen = new Set<number>([id]);
    for (let p = parent.get(root); p !== undefined && !seen.has(p); p = parent.get(root)) {
      seen.add(p);
      root = p;
      depth++;
    }
    return { root, depth };
  };
  return {
    chainOf: id => climb(id).root,
    roundOf: id => climb(id).depth,
    idsOf(chain) {
      const out = [chain];
      const seen = new Set(out);
      for (const id of out) for (const next of children.get(id) ?? []) if (!seen.has(next)) { seen.add(next); out.push(next); }
      return out;
    },
  };
}
