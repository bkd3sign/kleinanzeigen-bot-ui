import type { AdListItem } from '@/types/ad';
import type { Job } from '@/types/bot';

export function ad(overrides: Partial<AdListItem> = {}): AdListItem {
  return {
    title: 'Anzeige',
    active: true,
    type: 'OFFER',
    images: 2,
    repost_count: 0,
    price_reduction_count: 0,
    has_description: true,
    is_changed: false,
    is_orphaned: false,
    is_archived: false,
    file: 'ads/a.yaml',
    ...overrides,
  };
}

export function job(overrides: Partial<Job> = {}): Job {
  return {
    job_id: 'j1',
    command: 'publish',
    status: 'completed',
    started_at: '2026-12-02T10:00:00.000Z',
    finished_at: '2026-12-02T10:00:02.000Z',
    output: '',
    user_id: 'u1',
    workspace: '/ws',
    ...overrides,
  };
}
