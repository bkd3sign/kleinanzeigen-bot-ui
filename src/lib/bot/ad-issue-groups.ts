import type { AdIssue } from '@/types/bot';

export interface AdIssueGroup {
  cause: string;
  issues: AdIssue[];
}

/** Ads grouped by cause, the cause with the most ads first (ties keep log order). */
export function groupAdIssues(issues: AdIssue[]): AdIssueGroup[] {
  const groups = new Map<string, AdIssue[]>();
  for (const issue of issues) groups.set(issue.cause, [...(groups.get(issue.cause) ?? []), issue]);
  return [...groups].map(([cause, list]) => ({ cause, issues: list })).sort((a, b) => b.issues.length - a.issues.length);
}
