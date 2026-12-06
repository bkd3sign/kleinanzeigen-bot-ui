// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { clearLoginLoop, getLoginLoop, setLoginLoop } from '../loop-state';

describe('login loop state', () => {
  it('is kept per workspace and can be cleared', () => {
    expect(getLoginLoop('/a')).toBeUndefined();
    setLoginLoop('/a', 'recovered');
    setLoginLoop('/b', 'stuck');
    expect(getLoginLoop('/a')).toBe('recovered');
    expect(getLoginLoop('/b')).toBe('stuck');
    clearLoginLoop('/a');
    expect(getLoginLoop('/a')).toBeUndefined();
    expect(getLoginLoop('/b')).toBe('stuck');
    clearLoginLoop('/b');
  });
});
