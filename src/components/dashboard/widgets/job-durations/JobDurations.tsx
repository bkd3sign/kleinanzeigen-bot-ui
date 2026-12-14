'use client';

import { memo, useMemo } from 'react';
import { Badge, BarList, FieldHint, Panel, ShowMoreList, Table, TableCard, Td, Th, Tr, type BarItem } from '@/components/ui';
import { commandDurations, formatDayMonthYear, formatDurationShort, JOBS_MAX, useJobs, type WidgetSize } from '../sdk';

const SMALL_LIMIT = 3;
const MEDIUM_LIMIT = 5;
const LARGE_LIMIT = 8;

export type JobDurationsLook = 'bars' | 'table';

const runsText = (runs: number) => `${runs} ${runs === 1 ? 'Lauf' : 'Läufe'}`;

const TABLE_COLUMNS: Record<WidgetSize, readonly ('runs' | 'average' | 'longest' | 'errors' | 'last')[]> = {
  s: ['average'],
  m: ['runs', 'average', 'errors'],
  l: ['runs', 'average', 'longest', 'errors', 'last'],
};

const COLUMN_HEADS = { runs: 'Läufe', average: 'Ø Dauer', longest: 'Längste', errors: 'Fehler', last: 'Letzter Lauf' } as const;

/** Average run time per bot command over the recent finished jobs, and how many of them failed. */
export const JobDurations = memo(function JobDurations({ size, look = 'bars' }: { size: WidgetSize; look?: JobDurationsLook }) {

  const { data } = useJobs(undefined, true, JOBS_MAX, true);

  const { durations, runs, errors } = useMemo(() => {
    const list = commandDurations(data?.jobs ?? []);
    return {
      durations: list,
      runs: list.reduce((sum, d) => sum + d.runs, 0),
      errors: list.reduce((sum, d) => sum + d.errors, 0),
    };
  }, [data]);

  const bars = useMemo(() => {
    const longest = Math.max(...durations.map((d) => d.averageMs), 1);
    return durations.map<BarItem>((d, i) => ({
      key: d.command,
      label: d.command,
      value: formatDurationShort(d.averageMs),
      share: d.averageMs / longest,
      tone: i % 2 === 0 ? 'blue' : 'accent',
      // Runs and errors stay in the tooltip; the rows show the command, its average and the bar
      title: `${runsText(d.runs)}${d.errors > 0 ? `, davon ${d.errors} mit Fehler` : ''}`,
    }));
  }, [durations]);

  const cell = (d: (typeof durations)[number], column: (typeof TABLE_COLUMNS)[WidgetSize][number]) => {
    switch (column) {
      case 'runs': return d.runs;
      case 'average': return formatDurationShort(d.averageMs);
      case 'longest': return formatDurationShort(d.longestMs);
      case 'errors': return d.errors;
      case 'last': return formatDayMonthYear(d.lastStartedAt);
    }
  };

  let body;
  if (durations.length === 0) {
    body = <FieldHint>Noch keine abgeschlossenen Jobs.</FieldHint>;
  } else if (look === 'table') {
    const columns = TABLE_COLUMNS[size];
    const rows = size === 's' ? durations.slice(0, SMALL_LIMIT) : size === 'm' ? durations.slice(0, MEDIUM_LIMIT) : durations;
    body = (
      <TableCard bare>
        <Table>
          <thead>
            <tr>
              <Th>Befehl</Th>
              {columns.map((c) => <Th key={c} align="end">{COLUMN_HEADS[c]}</Th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <Tr key={d.command} plain>
                <Td strong mono>{d.command}</Td>
                {columns.map((c) => <Td key={c} align="end" nowrap={c === 'last'}>{cell(d, c)}</Td>)}
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableCard>
    );
  } else if (size === 's') {
    body = <BarList items={bars.slice(0, SMALL_LIMIT)} compact />;
  } else {
    body = (
      <ShowMoreList items={bars} initial={size === 'm' ? MEDIUM_LIMIT : LARGE_LIMIT}>
        {(shown, listId) => <BarList id={listId} items={shown} />}
      </ShowMoreList>
    );
  }

  return (
    <Panel
      title="Bot-Jobs"
      desc="Durchschnittliche Dauer je Befehl"
      aside={runs > 0 ? errors === 0 ? <Badge variant="success" dot>stabil</Badge> : <Badge variant="warning">{errors === 1 ? '1 Fehler' : `${errors} Fehler`}</Badge> : undefined}
      footer={runs > 0 ? <span>Aus den letzten {runs} abgeschlossenen {runs === 1 ? 'Lauf' : 'Läufen'}</span> : undefined}
    >
      {body}
    </Panel>
  );
});
