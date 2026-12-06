import { describe, expect, it } from 'vitest';
import { aiKeyHint } from '../key-hint';

describe('aiKeyHint', () => {
  it('sends admins to the settings and users to an admin, never to config.yaml', () => {
    expect(aiKeyHint(true)).toBe('API-Key unter Einstellungen → KI eintragen.');
    expect(aiKeyHint(false)).toBe('Den API-Key trägt ein Admin unter Einstellungen → KI ein.');
    expect(aiKeyHint(true) + aiKeyHint(false)).not.toContain('config.yaml');
  });
});
