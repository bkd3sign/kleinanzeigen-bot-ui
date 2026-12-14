// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: { value: boolean } }).IS_REACT_ACT_ENVIRONMENT = { value: true };

// The guard's two data sources, mocked per case; openAbout is asserted on the confirm answer.
const mocks = vi.hoisted(() => ({
  capabilities: { commands: ['publish'] as string[] | null, features: [] as string[] | null },
  openAbout: vi.fn(),
}));
vi.mock('@/hooks/useBotCommands', () => ({
  useBotCommands: () => ({
    supports: (command: string) => !!mocks.capabilities.commands?.includes(command),
    hasFeature: (feature: string) => !!mocks.capabilities.features?.includes(feature),
    known: () => Array.isArray(mocks.capabilities.commands),
  }),
}));
vi.mock('@/contexts/AboutModalContext', () => ({ useAboutModal: () => ({ openAbout: mocks.openAbout }) }));
const { useUnsupportedCommandGuard } = await import('../outdated-guard');

type Guard = ReturnType<typeof useUnsupportedCommandGuard>;

/** Probe that runs the guard (command or feature mode) on its button's click. */
function Probe({ mode, name, label }: { mode: 'command' | 'feature'; name: string; label: string }): React.ReactElement {
  const guard = useUnsupportedCommandGuard();
  return <button onClick={() => { void (mode === 'command' ? guard(name, label) : guard.feature(name, label)); }}>probe</button>;
}

/** Mount the probe, click it, and let the guard settle (modal mounts when the bot lacks the item). */
async function runGuard(mode: 'command' | 'feature', name: string, label: string): Promise<Root> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Probe mode={mode} name={name} label={label} />
      </QueryClientProvider>,
    );
  });
  const button = host.querySelector('button');
  if (!button) throw new Error('probe button missing');
  await act(async () => { button.click(); });
  return root;
}

/** Click the mounted modal's primary („Bot aktualisieren“) or secondary („Schließen“) button. */
async function answerDialog(confirm: boolean): Promise<void> {
  const dialog = document.querySelector('[role="dialog"]');
  if (!dialog) throw new Error('no modal mounted');
  const target = [...dialog.querySelectorAll('button')]
    .find((b) => b.textContent === (confirm ? 'Bot aktualisieren' : 'Schließen'));
  if (!target) throw new Error(`no "${confirm ? 'Bot aktualisieren' : 'Schließen'}" button`);
  await act(async () => { target.click(); });
}

beforeEach(async () => {
  vi.clearAllMocks();
  document.body.replaceChildren();
  mocks.capabilities = { commands: ['publish'], features: [] };
});

afterEach(async () => {
  // The imperative modal unmounts its container a tick after the answer; let that settle
  // before the next test clears the DOM out from under it.
  await new Promise((resolve) => setTimeout(resolve, 0));
});

describe('useUnsupportedCommandGuard', () => {
  it('lets a supported command run without any modal', async () => {
    await runGuard('command', 'publish', 'Veröffentlichen');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('lets an unknown binary run (capabilities null: the 409 route answer is the fallback)', async () => {
    mocks.capabilities = { commands: null, features: null };
    await runGuard('command', 'reserve', 'Reservieren');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('blocks a command the bot lacks, names command and label, and opens About on confirm', async () => {
    await runGuard('command', 'reserve', 'Reservieren');
    expect(document.body.textContent).toContain('„reserve“');
    expect(document.body.textContent).toContain('„Reservieren“');
    await answerDialog(true);
    expect(mocks.openAbout).toHaveBeenCalledTimes(1);
  });

  it('blocks without opening About when the modal is dismissed', async () => {
    await runGuard('command', 'reserve', 'Reservieren');
    await answerDialog(false);
    expect(mocks.openAbout).not.toHaveBeenCalled();
  });

  it('feature() lets a feature the bot supports run (the choiceFeatures gate passes it through)', async () => {
    mocks.capabilities = { commands: ['download'], features: ['download-drafts'] };
    await runGuard('feature', 'download-drafts', 'Entwürfe');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('feature() blocks optional features the bot lacks', async () => {
    await runGuard('feature', 'download-drafts', 'Entwürfe aus der App');
    expect(document.body.textContent).toContain('„Entwürfe aus der App“');
    expect(document.body.textContent).toContain('unterstützt');
    await answerDialog(false);
    expect(mocks.openAbout).not.toHaveBeenCalled();
  });
});
