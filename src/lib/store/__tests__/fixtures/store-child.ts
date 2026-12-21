// Bundled and run by dataset.test.ts as a second process against the same temp dir.
import { z } from 'zod';
import { dataset } from '../../dataset';
import { REGISTRY } from '../../registry';

REGISTRY.push({
  name: 'counter',
  scope: 'global',
  group: 'fixed',
  schema: z.object({ n: z.number(), pad: z.string().optional() }),
  version: 1,
  read: 'server',
});

async function main(): Promise<void> {
  const ws = process.env.CHILD_WS as string;
  const counter = dataset<{ n: number; pad?: string }>('counter', ws);
  if (process.env.CHILD_MODE === 'spin') {
    const pad = 'x'.repeat(2_000_000);
    process.send?.('started');
    for (;;) await counter.update(c => ({ n: (c?.n ?? 0) + 1, pad }));
  }
  for (let i = 0; i < Number(process.env.CHILD_COUNT); i++) await counter.update(c => ({ n: (c?.n ?? 0) + 1 }));
}

void main();
