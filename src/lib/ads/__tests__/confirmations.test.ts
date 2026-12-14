import { describe, it, expect, vi, beforeEach } from 'vitest';
import { confirmAllAdsBotCommand, confirmOutdatedRun } from '../confirmations';
import type { AdListItem } from '@/types/ad';
import type { CatalogIssue } from '@/types/catalog';

const { showConfirm } = vi.hoisted(() => ({ showConfirm: vi.fn() }));
vi.mock('@/components/ui', () => ({ showConfirm }));

describe('confirmAllAdsBotCommand', () => {
  beforeEach(() => {
    showConfirm.mockReset();
    showConfirm.mockResolvedValue(false);
  });

  it('asks before a run on every listing and returns the user decision', async () => {
    expect(await confirmAllAdsBotCommand('reserve', 'all')).toBe(false);
    expect(showConfirm).toHaveBeenCalledTimes(1);
  });

  it('runs without a dialog for explicit IDs and for commands that do not act on every listing', async () => {
    expect(await confirmAllAdsBotCommand('reserve', '123,456')).toBe(true);
    expect(await confirmAllAdsBotCommand('download', 'all')).toBe(true);
    expect(showConfirm).not.toHaveBeenCalled();
  });

  it('uses the solid danger button only for the irreversible delete', async () => {
    await confirmAllAdsBotCommand('delete', 'all');
    await confirmAllAdsBotCommand('activate', 'all');
    expect(showConfirm.mock.calls[0][5]).toBe('dangerSolid');
    expect(showConfirm.mock.calls[1][5]).toBe('accent');
  });
});

describe('confirmOutdatedRun', () => {
  const gone: CatalogIssue[] = [{ kind: 'category-missing' }];
  const ad = (id: number, extra: Partial<AdListItem> = {}): AdListItem => ({
    id, title: `Anzeige ${id}`, file: `ads/ad_${id}/ad_${id}.yaml`, active: true, is_archived: false, is_changed: false, is_orphaned: false,
    republication_interval: 7, updated_on: '2026-11-01T00:00:00Z', ...extra,
  } as AdListItem);
  const load = (ads: AdListItem[], protection = true) => async () => ({ ads, protection });
  const run = async (command: string, option: string, ads: AdListItem[]) => {
    const start = vi.fn();
    if (await confirmOutdatedRun(command, option, load(ads))) start();
    return start;
  };

  beforeEach(() => {
    showConfirm.mockReset();
    showConfirm.mockResolvedValue(true);
  });

  it('no outdated ad starts without dialog', async () => {
    const start = await run('publish', 'all', [ad(1), ad(2)]);
    expect(showConfirm).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('due run lists only due outdated ads', async () => {
    const dueAndOutdated = ad(1, { catalog_issues: gone });
    const notDue = ad(2, { catalog_issues: gone, updated_on: new Date().toISOString() });
    const dueFine = ad(3);
    await run('publish', 'due', [dueAndOutdated, notDue, dueFine]);
    expect(showConfirm).toHaveBeenCalledTimes(1);
    const [title, text, confirm, cancel, bullets] = showConfirm.mock.calls[0];
    expect(title).toBe('Anzeige ist veraltet');
    expect(text).toBe('„publish --ads=due“ enthält eine Anzeige, die Kleinanzeigen voraussichtlich ablehnt:');
    expect([confirm, cancel]).toEqual(['Ohne diese Anzeige starten', 'Abbrechen']);
    expect(bullets).toEqual(['Anzeige 1 – Kategorie gibt es nicht mehr – bitte neu wählen']);
  });

  it('several ads: title, count, link to the outdated list, accent button', async () => {
    await run('publish', 'all', [ad(1, { catalog_issues: gone }), ad(2, { catalog_issues: gone })]);
    const [title, text, , , , variant, extra] = showConfirm.mock.calls[0];
    expect(title).toBe('Veraltete Anzeigen im Lauf');
    expect(text).toBe('„publish --ads=all“ enthält 2 Anzeigen, die Kleinanzeigen voraussichtlich ablehnt:');
    expect(variant).toBe('accent');
    expect(extra).toEqual([{ text: 'Veraltete Anzeigen anzeigen →', href: '/ads?status=outdated' }]);
  });

  it('a single ad offers Bearbeiten instead of the link', async () => {
    await run('update', '5', [ad(5, { catalog_issues: [{ kind: 'attribute-gone', key: 'x_s', label: 'Zubehör' }] })]);
    const [title, , , , bullets, , extra] = showConfirm.mock.calls[0];
    expect(title).toBe('Anzeige ist veraltet');
    expect(bullets).toEqual(['Anzeige 5 – Feld ‚Zubehör‘ gibt es nicht mehr']);
    expect(extra).toEqual({ text: 'Bearbeiten', href: '/ads/edit?file=ads%2Fad_5%2Fad_5.yaml', button: true });
  });

  it('more than five are summarized', async () => {
    const many = [1, 2, 3, 4, 5, 6, 7].map((id) => ad(id, { catalog_issues: gone }));
    await run('publish', 'all', many);
    const bullets = showConfirm.mock.calls[0][4] as string[];
    expect(bullets).toHaveLength(6);
    expect(bullets[5]).toBe('… und 2 weitere');
  });

  it('cancel starts no job; „Ohne diese Anzeigen starten“ runs it', async () => {
    showConfirm.mockResolvedValueOnce(false);
    expect(await run('publish', 'all', [ad(1, { catalog_issues: gone })])).not.toHaveBeenCalled();
    expect(await run('publish', 'all', [ad(1, { catalog_issues: gone })])).toHaveBeenCalledTimes(1);
  });

  it('an update still says „Trotzdem starten“: it runs the outdated ads', async () => {
    await run('update', '5', [ad(5, { catalog_issues: gone })]);
    expect(showConfirm.mock.calls[0][2]).toBe('Trotzdem starten');
  });

  it('the plural label for several outdated ads, „Trotzdem starten“ when an ad with an unknown shipping option is listed too', async () => {
    await run('publish', 'all', [ad(1, { catalog_issues: gone }), ad(2, { catalog_issues: gone })]);
    expect(showConfirm.mock.calls[0][2]).toBe('Ohne diese Anzeigen starten');
    showConfirm.mockClear();
    await run('publish', 'all', [ad(1, { catalog_issues: gone }), ad(4, { shipping_type: 'SHIPPING', shipping_options: ['DHL_99'] })]);
    expect(showConfirm.mock.calls[0][2]).toBe('Trotzdem starten');
  });

  it('with the protection off a publish sends the broken ads along: „Trotzdem starten“ for one and for several', async () => {
    const start = vi.fn();
    const one = [ad(1, { catalog_issues: gone })];
    if (await confirmOutdatedRun('publish', 'all', async () => ({ ads: one, protection: false }))) start();
    expect(showConfirm.mock.calls[0][2]).toBe('Trotzdem starten');
    expect(start).toHaveBeenCalledTimes(1);

    showConfirm.mockClear();
    await confirmOutdatedRun('publish', 'all', async () => ({ ads: [ad(1, { catalog_issues: gone }), ad(2, { catalog_issues: gone })], protection: false }));
    expect(showConfirm.mock.calls[0][2]).toBe('Trotzdem starten');

    // With the switch on the broken ads are left out; unknown (the switch could not be read) promises nothing and says „Trotzdem starten“.
    showConfirm.mockClear();
    await confirmOutdatedRun('publish', 'all', async () => ({ ads: one, protection: true }));
    expect(showConfirm.mock.calls[0][2]).toBe('Ohne diese Anzeige starten');
    showConfirm.mockClear();
    await confirmOutdatedRun('publish', 'all', async () => ({ ads: one }));
    expect(showConfirm.mock.calls[0][2]).toBe('Trotzdem starten');
  });

  it('extend never asks', async () => {
    const load = vi.fn(async () => ({ ads: [ad(1, { catalog_issues: gone })] }));
    for (const command of ['extend', 'reserve', 'activate', 'delete']) expect(await confirmOutdatedRun(command, 'all', load)).toBe(true);
    expect(showConfirm).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it('incomplete ad appears in the publish dialog', async () => {
    await run('publish', '7', [ad(7, { catalog_issues: [{ kind: 'required-missing', key: 'schaden_s', label: 'Fahrzeugzustand' }] })]);
    expect(showConfirm.mock.calls[0][0]).toBe('Anzeige ist unvollständig');
    expect(showConfirm.mock.calls[0][4]).toEqual(['Anzeige 7 – Pflichtfeld ‚Fahrzeugzustand‘ fehlt']);
  });

  it('a mixed run links to both lists', async () => {
    await run('publish', 'all', [ad(1, { catalog_issues: gone }), ad(2, { catalog_issues: [{ kind: 'required-missing', key: 'k', label: 'K' }] })]);
    expect(showConfirm.mock.calls[0][6]).toEqual([
      { text: 'Veraltete Anzeigen anzeigen →', href: '/ads?status=outdated' },
      { text: 'Unvollständige Anzeigen anzeigen →', href: '/ads?status=incomplete' },
    ]);
  });

  it('a downloaded ad without interval and with an old created_on is due and listed', async () => {
    const downloaded = ad(9, { catalog_issues: gone, republication_interval: undefined, updated_on: undefined, created_on: new Date(Date.now() - 55 * 86400000).toISOString() });
    await run('publish', 'due', [downloaded]);
    expect(showConfirm).toHaveBeenCalledTimes(1);
  });

  it('a failing ad list never blocks the run', async () => {
    expect(await confirmOutdatedRun('publish', 'all', async () => { throw new Error('offline'); })).toBe(true);
    expect(showConfirm).not.toHaveBeenCalled();
  });

  it('a shipped ad with a code the bot does not know is listed; a pickup ad with the same code is not', async () => {
    const unknownCode = ad(4, { shipping_type: 'SHIPPING', shipping_options: ['DHL_99'] });
    const pickup = ad(5, { shipping_type: 'PICKUP', shipping_options: ['DHL_99'] });
    const known = ad(6, { shipping_type: 'SHIPPING', shipping_options: ['DHL_2', 'Hermes_S'] });
    const start = await run('publish', 'all', [unknownCode, pickup, known]);
    expect(showConfirm).toHaveBeenCalledTimes(1);
    const [title, text, confirm, , lines] = showConfirm.mock.calls[0];
    expect(title).toBe('Versand prüfen');
    expect(text).toContain('voraussichtlich scheitert');
    expect(confirm).toBe('Trotzdem starten');
    expect(lines).toEqual(['Anzeige 4 – Unbekannte Versandoption „DHL_99“ – der Bot kennt sie nicht']);
    expect(start).toHaveBeenCalledTimes(1);
  });
});
