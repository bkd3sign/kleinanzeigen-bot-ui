import { describe, it, expect } from 'vitest';
import { groupAdIssues } from '../ad-issue-groups';
import type { AdIssue } from '@/types/bot';

const issue = (title: string, cause: string): AdIssue => ({ title, cause, area: 'other' });

describe('groupAdIssues', () => {
  it('groups by cause, biggest group first, log order inside and between equal groups', () => {
    const groups = groupAdIssues([issue('A', 'x'), issue('B', 'y'), issue('C', 'y'), issue('D', 'z'), issue('E', 'x'), issue('F', 'y')]);
    expect(groups.map((g) => [g.cause, g.issues.map((i) => i.title)])).toEqual([
      ['y', ['B', 'C', 'F']],
      ['x', ['A', 'E']],
      ['z', ['D']],
    ]);
  });

  it('returns nothing for no issues', () => {
    expect(groupAdIssues([])).toEqual([]);
  });
});
