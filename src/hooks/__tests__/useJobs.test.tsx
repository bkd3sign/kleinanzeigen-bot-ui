import { describe, it, expect, vi, beforeEach } from 'vitest';

const { get, options } = vi.hoisted(() => ({
  get: vi.fn(),
  options: { last: undefined as undefined | { queryKey: unknown[]; queryFn: () => unknown } },
}));
vi.mock('@/lib/api/client', () => ({ api: { get } }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: (opts: { queryKey: unknown[]; queryFn: () => unknown }) => { options.last = opts; return {}; },
  useMutation: () => ({}),
  useQueryClient: () => ({}),
}));

import { useJobs, JOBS_DEFAULT, JOBS_MAX } from '../useJobs';

const useUrlOf = (...args: Parameters<typeof useJobs>) => {
  get.mockClear();
  useJobs(...args);
  options.last?.queryFn();
  return get.mock.calls[0][0] as string;
};

beforeEach(() => {
  get.mockResolvedValue({ jobs: [], total: 0 });
});

describe('useJobs', () => {
  it('asks for the newest 10 jobs by default', () => {
    expect(JOBS_DEFAULT).toBe(10);
    expect(useUrlOf()).toBe('/api/jobs?limit=10');
  });

  it('passes status, mine and limit', () => {
    expect(useUrlOf('failed', true, 5)).toBe('/api/jobs?status=failed&mine=1&limit=5');
  });

  it('requests the lean list with summary, under its own query key', () => {
    expect(useUrlOf(undefined, true, JOBS_MAX, true)).toBe('/api/jobs?mine=1&limit=100&summary=1');
    expect(options.last?.queryKey).toEqual(['jobs', undefined, true, 100, 'summary']);
  });
});
