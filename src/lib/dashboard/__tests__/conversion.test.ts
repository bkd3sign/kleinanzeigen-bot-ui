import { describe, it, expect } from 'vitest';
import { categoryConversion } from '../conversion';

const row = (category: string, views: number, watchlist: number, replies: number) => ({ category, views, watchlist, replies });

describe('categoryConversion', () => {
  it('sums the ads of a category and gives the rates against its views, most views first', () => {
    const out = categoryConversion([row('a', 500, 50, 5), row('b', 234, 23, 2), row('a', 1000, 100, 10)]);
    expect(out.map((c) => c.category)).toEqual(['a', 'b']);
    expect(out[0]).toMatchObject({ views: 1500, watchlist: 150, replies: 15, watchlistRate: 0.1, repliesRate: 0.01 });
  });

  it('has rate 0 for a category without views and keeps only the top n', () => {
    const out = categoryConversion([row('a', 0, 4, 1), ...Array.from({ length: 6 }, (_, i) => row(`c${i}`, 10 + i, 1, 0))], 5);
    expect(out).toHaveLength(5);
    expect(out.find((c) => c.category === 'a')).toBeUndefined();
    expect(categoryConversion([row('a', 0, 4, 1)])[0]).toMatchObject({ watchlistRate: 0, repliesRate: 0 });
  });

  it('is empty without rows', () => {
    expect(categoryConversion([])).toEqual([]);
  });
});
