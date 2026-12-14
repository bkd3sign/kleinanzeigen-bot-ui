import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  toast: vi.fn(),
  submit: null as null | ((code: string) => Promise<void>),
}));

vi.mock('@/lib/api/client', () => ({ api: { post: mocks.post } }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('../MfaCodeInput', () => ({
  MfaCodeInput: (props: { onSubmit: (code: string) => Promise<void> }) => {
    mocks.submit = props.onSubmit;
    return null;
  },
}));

import { MfaBanner } from '../MfaBanner';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let client: QueryClient;

const submit = async (answer: unknown) => {
  mocks.post.mockResolvedValueOnce(answer);
  await act(async () => { await mocks.submit?.('123456'); });
};

beforeEach(() => {
  mocks.post.mockReset();
  mocks.toast.mockReset();
  host = document.createElement('div');
  root = createRoot(host);
  client = new QueryClient();
  vi.spyOn(client, 'invalidateQueries');
  return act(async () => { root.render(<QueryClientProvider client={client}><MfaBanner jobId="j1" /></QueryClientProvider>); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
});

describe('MfaBanner submit', () => {
  it('shows the route message as a success when the run restarts', async () => {
    await submit({ message: 'MFA erfolgreich — Befehl wird wiederholt', job: { job_id: 'j2' } });
    expect(mocks.post).toHaveBeenCalledWith('/api/bot/mfa/submit', { job_id: 'j1', code: '123456' });
    expect(mocks.toast).toHaveBeenCalledWith('success', 'MFA erfolgreich — Befehl wird wiederholt');
  });

  it('says the ads wait in the queue instead of claiming a restart, and reloads the publish queue', async () => {
    await submit({ message: 'MFA erfolgreich — die Anzeigen warten in der Warteschlange (nächster Start 15:00)', queued: 2 });
    expect(mocks.toast).toHaveBeenCalledWith('info', 'MFA erfolgreich — die Anzeigen warten in der Warteschlange (nächster Start 15:00)');
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['publish-queue'] });
  });

  it('shows the held and already-published messages as sent', async () => {
    await submit({ message: 'MFA erfolgreich — die Anzeigen laufen bereits in einem anderen Auftrag' });
    expect(mocks.toast).toHaveBeenLastCalledWith('success', 'MFA erfolgreich — die Anzeigen laufen bereits in einem anderen Auftrag');
  });

  it('falls back to a plain success text without a message', async () => {
    await submit({});
    expect(mocks.toast).toHaveBeenCalledWith('success', 'MFA erfolgreich');
  });

  it('shows the route error, for example when the job no longer waits', async () => {
    mocks.post.mockRejectedValueOnce(new Error('Der Job wartet nicht mehr auf einen MFA-Code'));
    await act(async () => { await mocks.submit?.('123456'); });
    expect(mocks.toast).toHaveBeenCalledWith('error', 'Der Job wartet nicht mehr auf einen MFA-Code');
  });
});
