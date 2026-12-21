import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { job } from '@/lib/dashboard/__tests__/fixtures';
import { jobRunOf } from '@/lib/store/history';
import { jobsView } from '@/lib/store/views/jobs';
import type { Job } from '@/types/bot';
import type { WidgetSize } from '@/lib/dashboard/widget-types';

const mocks = vi.hoisted(() => ({ view: undefined as unknown }));
vi.mock('@/hooks/useData', () => ({ useData: () => ({ data: mocks.view }) }));

/** The jobs view for the finished runs of these jobs, as it stood on 16 Dec 2026. */
const setJobs = (jobs: Job[]) => {
  mocks.view = jobsView(jobs.map((j) => { const { at, run } = jobRunOf(j); return { at, value: run }; }), 30, new Date('2026-12-16T10:00:00Z'));
};

import { JobDurations } from '../JobDurations';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// The table card watches its size for the scroll shadows, which jsdom cannot provide.
Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

const commands = ['publish', 'update', 'download', 'extend', 'verify', 'delete', 'list'];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  // Seven commands, the earlier ones with more runs so the order is fixed; publish has one failed run and one 10 s run.
  const jobs: Job[] = commands.flatMap((command, i) =>
    Array.from({ length: commands.length - i }, (_, n) => job({ job_id: `${command}${n}`, command })));
  jobs.push(job({ job_id: 'slow', command: 'publish', status: 'failed', started_at: '2026-12-05T10:00:00.000Z', finished_at: '2026-12-05T10:00:10.000Z' }));
  setJobs(jobs);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = (size: WidgetSize, look?: 'bars' | 'table') => act(async () => { root.render(<JobDurations size={size} look={look} />); });
const items = () => [...host.querySelectorAll('li')].map((li) => li.textContent ?? '');
const bars = () => host.querySelectorAll('[aria-hidden="true"]');
const tableRows = () => [...host.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
const heads = () => [...host.querySelectorAll('thead th')].map((th) => th.textContent);

describe('JobDurations bars (default look)', () => {
  it('bars s shows 3 bar rows with the average, without a fold control', async () => {
    await render('s');
    const rows = items();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('publish');
    expect(rows[0]).toMatch(/\d+(,\d)? s/);
    expect(host.textContent).not.toContain('extend');
    expect(bars()).toHaveLength(3);
    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector('table')).toBeNull();
  });

  it('bars m shows 5 bar rows with the average, the runs and errors only in the tooltip', async () => {
    await render('m', 'bars');
    const rows = items();
    expect(rows).toHaveLength(5);
    expect(bars()).toHaveLength(5);
    expect(rows[0]).not.toContain('Läufe');
    expect(host.querySelector('li [title]')?.getAttribute('title')).toBe('8 Läufe, davon 1 mit Fehler');
    expect(host.textContent).toContain('extend');
    expect(host.textContent).not.toContain('delete');
    expect(host.querySelector('table')).toBeNull();
  });

  it('bars l shows every command as a bar row with its average and no detail line', async () => {
    await render('l');
    expect(host.querySelector('table')).toBeNull();
    expect(bars()).toHaveLength(7);
    const rows = items();
    expect(rows).toHaveLength(7);
    expect(rows[0]).toContain('publish');
    expect(rows[0]).toMatch(/\d+(,\d)? s/);
    for (const row of rows) expect(row).not.toContain('Läufe');
    expect(host.textContent).not.toContain('Letzter Lauf');
  });

  it('bars l folds a long list behind a fold control', async () => {
    setJobs([...commands, 'login', 'diagnose', 'version'].map((command, i) => job({ job_id: `x${i}`, command })));
    await render('l');
    expect(bars().length).toBeLessThan(10);
    expect(host.querySelector('button')?.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('JobDurations table look', () => {
  it('table s shows the top 3 as a table with command and average', async () => {
    await render('s', 'table');
    expect(heads()).toEqual(['Befehl', 'Ø Dauer']);
    const rows = tableRows();
    expect(rows).toHaveLength(3);
    expect(rows[0][0]).toBe('publish');
    expect(rows[0][1]).toMatch(/\d+(,\d)? s/);
    expect(bars()).toHaveLength(0);
  });

  it('table body rows are the shared table row (with the row divider), not a bare tr', async () => {
    await render('m', 'table');
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.className).not.toBe('');
  });

  it('table m shows 5 rows with runs and errors', async () => {
    await render('m', 'table');
    expect(heads()).toEqual(['Befehl', 'Läufe', 'Ø Dauer', 'Fehler']);
    const rows = tableRows();
    expect(rows).toHaveLength(5);
    expect(rows[0][0]).toBe('publish');
    expect(rows[0][1]).toBe('8');
    expect(rows[0][3]).toBe('1');
    expect(rows[1][3]).toBe('0');
  });

  it('table l shows every command with runs, average, longest, errors and last run', async () => {
    await render('l', 'table');
    expect(heads()).toEqual(['Befehl', 'Läufe', 'Ø Dauer', 'Längste', 'Fehler', 'Letzter Lauf']);
    const rows = tableRows();
    expect(rows).toHaveLength(7);
    expect(rows[0].slice(0, 2)).toEqual(['publish', '8']);
    expect(rows[0][3]).toBe('10 s');
    expect(rows[0][4]).toBe('1');
    expect(rows[0][5]).toBe('05.12.2026');
    expect(rows[1][4]).toBe('0');
  });
});

describe('JobDurations empty state', () => {
  it('shows the hint without finished jobs in every size and look', async () => {
    setJobs([]);
    for (const look of ['bars', 'table'] as const) {
      for (const size of ['s', 'm', 'l'] as const) {
        await render(size, look);
        expect(host.textContent).toContain('Noch keine abgeschlossenen Jobs.');
      }
    }
  });
});
