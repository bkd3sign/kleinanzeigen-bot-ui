import { describe, it, expect, vi } from 'vitest';
import { QUOTA_LINK_EVENT, notifyQuotaLink } from '../quota-link';

describe('notifyQuotaLink', () => {
  it('tells the board only when the dashboard is the current page', () => {
    const listener = vi.fn();
    window.addEventListener(QUOTA_LINK_EVENT, listener);
    notifyQuotaLink('/ads');
    notifyQuotaLink(null);
    expect(listener).not.toHaveBeenCalled();
    notifyQuotaLink('/dashboard');
    expect(listener).toHaveBeenCalledOnce();
    window.removeEventListener(QUOTA_LINK_EVENT, listener);
  });
});
