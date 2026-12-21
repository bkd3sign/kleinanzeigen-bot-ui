import { describe, it, expect } from 'vitest';
import { SAMPLE as buyerActivity } from '../buyer-activity/sample';
import { SAMPLE as jobDurations } from '../job-durations/sample';
import { SAMPLE as kaProfile } from '../ka-profile/sample';
import { SAMPLE as quota } from '../quota/sample';
import { SAMPLE as priceProjection } from '../price-projection/sample';

// These predicates read route answers that can arrive partial ({} or without arrays); a throw would break the card.
const partial = [undefined, {}, { state: 'ok' }, { durations: undefined }] as const;

describe('sample predicates on partial route answers', () => {
  const cases: [string, (input: never) => boolean][] = [
    ['buyer-activity', buyerActivity.isEmpty as (input: never) => boolean],
    ['job-durations', jobDurations.isEmpty as (input: never) => boolean],
    ['ka-profile', kaProfile.isEmpty as (input: never) => boolean],
    ['quota', quota.isEmpty as (input: never) => boolean],
    ['price-projection', priceProjection.isEmpty as (input: never) => boolean],
  ];
  it.each(cases)('%s treats a missing or partial answer as empty without throwing', (_id, isEmpty) => {
    for (const input of partial) {
      expect(() => isEmpty(input as never)).not.toThrow();
    }
    expect(isEmpty(undefined as never)).toBe(true);
  });
});
