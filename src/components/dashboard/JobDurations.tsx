'use client';

import { memo, useMemo } from 'react';
import { Badge, FieldHint, Panel, ShowMoreList } from '@/components/ui';
import { commandDurations, formatDurationShort } from '@/lib/dashboard/job-stats';
import { JOBS_MAX, useJobs } from '@/hooks/useJobs';
import { BarList, type BarItem } from './BarList';

/** Average run time per bot command over the recent finished jobs, and how many of them failed. */
export const JobDurations = memo(function JobDurations() {
  const { data } = useJobs(undefined, true, JOBS_MAX, true);

  const { commands, runs, errors } = useMemo(() => {
    const durations = commandDurations(data?.jobs ?? []);
    const longest = Math.max(...durations.map((d) => d.averageMs), 1);
    const runCount = durations.reduce((sum, d) => sum + d.runs, 0);
    const errorCount = durations.reduce((sum, d) => sum + d.errors, 0);
    const rows: BarItem[] = durations.map((d, i) => ({
      key: d.command,
      label: d.command,
      value: formatDurationShort(d.averageMs),
      share: d.averageMs / longest,
      tone: i % 2 === 0 ? 'blue' : 'accent',
      title: `${d.runs} ${d.runs === 1 ? 'Lauf' : 'Läufe'}${d.errors > 0 ? `, davon ${d.errors} mit Fehler` : ''}`,
    }));
    return { commands: rows, runs: runCount, errors: errorCount };
  }, [data]);

  return (
    <Panel
      title="Bot-Jobs"
      desc="Durchschnittliche Dauer je Befehl"
      aside={runs > 0 ? errors === 0 ? <Badge variant="success" dot>stabil</Badge> : <Badge variant="warning">{errors === 1 ? '1 Fehler' : `${errors} Fehler`}</Badge> : undefined}
      footer={runs > 0 ? <span>Aus den letzten {runs} abgeschlossenen {runs === 1 ? 'Lauf' : 'Läufen'}</span> : undefined}
    >
      {commands.length === 0 ? <FieldHint>Noch keine abgeschlossenen Jobs.</FieldHint> : (
        // First 5 commands; the error count sits in the badge at the top right
        <ShowMoreList items={commands}>
          {(shown, listId) => <BarList id={listId} items={shown} />}
        </ShowMoreList>
      )}
    </Panel>
  );
});
