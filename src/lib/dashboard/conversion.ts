export interface ConversionRow {
  category: string;
  views: number;
  watchlist: number;
  replies: number;
}

export interface CategoryConversion extends ConversionRow {
  /** Watchlist entries per view, 0–1 (0 without views). */
  watchlistRate: number;
  /** Inquiries per view, 0–1 (0 without views). */
  repliesRate: number;
}

/** Per-ad figures summed per category, most views first (ties: name), cut to the top `limit`. */
export function categoryConversion(rows: readonly ConversionRow[], limit = 5): CategoryConversion[] {
  const groups = new Map<string, ConversionRow>();
  for (const r of rows) {
    const group = groups.get(r.category) ?? { category: r.category, views: 0, watchlist: 0, replies: 0 };
    group.views += r.views;
    group.watchlist += r.watchlist;
    group.replies += r.replies;
    groups.set(r.category, group);
  }
  return [...groups.values()]
    .sort((a, b) => b.views - a.views || a.category.localeCompare(b.category))
    .slice(0, limit)
    .map((g) => ({ ...g, watchlistRate: g.views > 0 ? g.watchlist / g.views : 0, repliesRate: g.views > 0 ? g.replies / g.views : 0 }));
}
