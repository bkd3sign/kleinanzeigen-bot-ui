'use client';

import { formatDay, formatDayMonth, formatInt, localDate, type AdChainRound } from '../sdk';
import { Dual, FIGURE_HEADS, HistoryBodyRow, HistoryHeadRow, HistoryTable } from './HistoryTable';

interface ChainRoundsProps {
  rounds: readonly AdChainRound[];
  totals: { views: number; watchlist: number; replies: number };
}

/** Where a round ran: its first recorded day up to its last, or up to now while it is the online round; long and short form. */
function period(round: AdChainRound): { long: string; short: string } {
  const from = round.from ? formatDay(round.from) : '–';
  const fromShort = round.from ? formatDayMonth(localDate(round.from)) : '–';
  if (round.online) return { long: `${from} – (online)`, short: `seit ${fromShort}` };
  if (!round.to) return { long: from, short: fromShort };
  return { long: `${from} – ${formatDay(round.to)}`, short: `${fromShort}–${formatDayMonth(localDate(round.to))}` };
}

const figures = (f: { views: number; watchlist: number; replies: number }) => [formatInt(f.replies), formatInt(f.views), formatInt(f.watchlist)] as const;

/** The figures of every round of a reposted ad (each id counts from 0) and their sum, in the table of the day list. */
export function ChainRounds({ rounds, totals }: ChainRoundsProps) {
  return (
    <div data-testid="chain-rounds">
      <HistoryTable kind="rounds" head={<HistoryHeadRow first="Runde" figures={FIGURE_HEADS} />}>
        {rounds.map((round) => {
          const when = period(round);
          return <HistoryBodyRow key={round.index} first={<Dual long={`Runde ${round.index} · ${when.long}`} short={`R${round.index} · ${when.short}`} />} figures={figures(round)} />;
        })}
        <HistoryBodyRow first="Gesamt" figures={figures(totals)} strong />
      </HistoryTable>
    </div>
  );
}
