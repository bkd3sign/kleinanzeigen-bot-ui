import { describe, it, expect } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { repeatErrorMessage } from '../repeat-error';

const GENERIC = 'Befehl konnte nicht wiederholt werden';

describe('repeatErrorMessage', () => {
  it.each([
    'Alle Anzeigen dieses Laufs sind inzwischen veröffentlicht',
    'Keine Anzeige dieses Laufs ist mehr zu veröffentlichen',
    'Anzeige „Sofa Geändert“ ist archiviert und kann nicht erneut veröffentlicht werden',
    'Anzeige „ad_weg.yaml“ gibt es nicht mehr',
    'Ungültiger Bot-Befehl',
  ])('shows the German reason of a 4xx answer: %s', (detail) => {
    expect(repeatErrorMessage(new ApiError(400, detail))).toBe(detail);
  });

  it.each([
    [new ApiError(404, 'Job not found')],
    [new ApiError(403, 'Not authorized')],
    [new ApiError(401, 'Authentication required')],
    [new ApiError(403, 'Admin access required')],
    [new ApiError(500, 'Alle Anzeigen sind veröffentlicht')],
    [new ApiError(400, '')],
    [new Error('Failed to fetch')],
    [new Error('Alle Anzeigen sind veröffentlicht')],
    ['text'],
    [undefined],
  ])('falls back to the German generic line for %s', (err) => {
    expect(repeatErrorMessage(err)).toBe(GENERIC);
  });
});
