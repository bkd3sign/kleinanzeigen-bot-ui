'use client';

import { useMemo } from 'react';
import { useCatalog } from '@/hooks/useCatalog';
import { getCategoryRules } from '@/lib/ads/category-rules';
import type { CategoryRules } from '@/types/catalog';

/** Rule set of the category once the catalog is loaded; null meanwhile and for categories without rules. */
export function useCategoryRules(category: string): CategoryRules | null {
  const catalog = useCatalog();
  return useMemo(() => (catalog ? getCategoryRules(catalog, category) : null), [catalog, category]);
}
