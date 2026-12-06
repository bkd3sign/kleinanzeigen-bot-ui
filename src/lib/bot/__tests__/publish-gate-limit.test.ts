import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

const ka = vi.hoisted(() => ({ callKaAction: vi.fn() }));
vi.mock('@/lib/ka/action', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), callKaAction: ka.callKaAction }));

import { publishGate } from '../publish-gate';

let ws: string;
beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-gate-limit-'));
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'ads', 'ad_porsche.yaml'), yaml.dump({ title: 'porsche', category: '210/216', price: 35_000 }));
  ka.callKaAction.mockReset().mockResolvedValue({ status: 'unreachable' });
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('publishGate and the Kleinanzeigen budget', () => {
  it('asks Kleinanzeigen about a car only when the budget allows it', async () => {
    await publishGate(ws, { ads: 'new' }, { fees: false, quota: false }, undefined, () => true);
    expect(ka.callKaAction).toHaveBeenCalled();
  });

  // Out of budget: no live question, the price rule (a car from 30.000 €) still stops the run.
  it('falls back to the price rule without asking when the budget is used up', async () => {
    const gate = await publishGate(ws, { ads: 'new' }, { fees: false, quota: false }, undefined, () => false);
    expect(ka.callKaAction).not.toHaveBeenCalled();
    expect('stop' in gate && gate.stop.status).toBe(409);
  });

  // The budget counts real questions: a refused one is not cached, so each car of an uncached price asks the budget.
  it('spends one budget call per live car question that misses the cache', async () => {
    for (const [name, price] of [['cayman', 40_000], ['macan', 41_000]] as const) {
      fs.writeFileSync(path.join(ws, 'ads', `ad_${name}.yaml`), yaml.dump({ title: name, category: '210/216', price }));
    }
    let left = 1;
    const budget = vi.fn(() => left-- > 0);
    await publishGate(ws, { ads: 'new' }, { fees: false, quota: false }, undefined, budget);
    expect(budget).toHaveBeenCalledTimes(3);
    expect(ka.callKaAction).toHaveBeenCalledTimes(1);
  });

  // A valid cached answer (a failed one counts for a minute) is used without budget.
  it('costs no budget for a car whose answer is cached; a refused miss falls back to the rule', async () => {
    await publishGate(ws, { ads: 'new' }, { fees: false, quota: false }, undefined, () => true);
    expect(ka.callKaAction).toHaveBeenCalledTimes(1);
    const budget = vi.fn(() => false);
    const gate = await publishGate(ws, { ads: 'new' }, { fees: false, quota: false }, undefined, budget);
    expect(budget).not.toHaveBeenCalled();
    expect(ka.callKaAction).toHaveBeenCalledTimes(1);
    expect('stop' in gate && gate.stop.status).toBe(409);

    fs.writeFileSync(path.join(ws, 'ads', 'ad_porsche.yaml'), yaml.dump({ title: 'porsche', category: '210/216', price: 36_000 }));
    const refused = await publishGate(ws, { ads: 'new' }, { fees: false, quota: false }, undefined, budget);
    expect(budget).toHaveBeenCalledTimes(1);
    expect(ka.callKaAction).toHaveBeenCalledTimes(1);
    expect('stop' in refused && refused.stop.status).toBe(409);
  });
});
