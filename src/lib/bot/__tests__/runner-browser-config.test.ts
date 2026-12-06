import { describe, it, expect } from 'vitest';
import { applyBrowserMode } from '../runner';

describe('applyBrowserMode', () => {
  it('invisible run → headless args on the shared profile', () => {
    const merged: Record<string, unknown> = { browser: { mode: 'headless', arguments: ['--no-sandbox'] } };
    applyBrowserMode(merged, '/ws', false);
    const b = merged.browser as Record<string, unknown>;
    expect(b.arguments).toContain('--headless=new');
    expect(b.user_data_dir).toBe('/ws/.temp/browser-profile');
    expect(b.use_private_window).toBe(false);
  });
  it('visible run → own window on the shared profile, no attach to another browser', () => {
    const merged: Record<string, unknown> = { browser: { mode: 'visible', arguments: ['--no-sandbox'] } };
    applyBrowserMode(merged, '/ws', true);
    const b = merged.browser as Record<string, unknown>;
    expect(b.arguments).toEqual(['--no-sandbox', '--user-data-dir=/ws/.temp/browser-profile']);
  });
});
