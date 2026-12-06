// The fee dialog of the app: ads that cost money on Kleinanzeigen before a publish (and extend) starts. Callers ask
// imperatively and wait for the choice, the host in the app shell shows it (same pattern as `quota-dialog.ts`).
// Pure helpers (rows, partial run, copy) live here too so the flow and the modal share one source.

import type { AdListItem } from '@/types/ad';
import type { FeeNotice } from '@/lib/ads/fee-rules';

/** What the fee dialog resolves to. `partial` = run without the paid ads (publish) / extend only the others (extend). */
export type FeeChoice = 'partial' | 'all' | 'draft' | 'cancel';

export interface FeeRow {
  file: string;
  title: string;
  /** „9,99 €“; null when Kleinanzeigen names no amount. */
  price: string | null;
  text: string;
}

export interface FeeDialogPlan {
  kind: 'publish' | 'extend';
  rows: FeeRow[];
  /** Ads that stay in the run without the paid ones (files for publish, IDs for extend); null = no such button. */
  partialFiles: string[] | null;
  /** The ad is saved already: „Als Entwurf speichern“ is a way out. */
  offerDraft: boolean;
  /** From the ad form: the form's own ad is free, the paid ones are other drafts of the same „new“ run. */
  otherDraft?: boolean;
}

const titleOf = (title: string | null | undefined): string => title?.trim() || '(Ohne Titel)';

/**
 * The paid ads among the targets, in the targets' order (same rule as the server's `feeStopsOf`): a `quota-full`
 * notice is the quota dialog's business, an estimate from the local list (`approximate`) only a hint.
 */
export function feeRowsOf(targets: Pick<AdListItem, 'file' | 'title'>[], notices: Record<string, FeeNotice>): FeeRow[] {
  const rows: FeeRow[] = [];
  for (const t of targets) {
    const n = notices[t.file];
    if (n && n.reason !== 'quota-full' && !n.approximate) rows.push({ file: t.file, title: titleOf(t.title), price: n.price, text: n.text });
  }
  return rows;
}

/** The targets without the paid ones, in the targets' order; null when nothing else would run. */
export function withoutPaid(targets: { file: string }[], paidFiles: Iterable<string>): string[] | null {
  const paid = new Set(paidFiles);
  const rest = targets.filter((t) => !paid.has(t.file)).map((t) => t.file);
  return rest.length > 0 ? rest : null;
}

export interface FeeCopy {
  title: string;
  message: string;
  partialLabel: string;
  /** The list under the message; hidden when the message names the one ad already. */
  showRows: boolean;
}

export function feeCopyOf(plan: FeeDialogPlan): FeeCopy {
  const n = plan.rows.length;
  // Same wording as the quota dialog's partial button („3 veröffentlichen“): the number of ads that still run.
  const rest = plan.partialFiles?.length ?? 0;
  if (plan.kind === 'extend') {
    const [first] = plan.rows;
    return {
      title: '„extend“ ausführen?',
      message: n === 1
        ? `Verlängern kostet bei Kleinanzeigen ${first.price ?? 'Geld'} für „${first.title}“ (wie das Einstellen). Der Bot kann nicht bezahlen – die Anzeige würde nicht verlängert.`
        : `Verlängern kostet bei Kleinanzeigen Geld für ${n} Anzeigen (wie das Einstellen). Der Bot kann nicht bezahlen – sie würden nicht verlängert.`,
      partialLabel: `${rest} andere verlängern`,
      showRows: n > 1,
    };
  }
  if (plan.otherDraft) {
    // The form's own ad is free; the paid ones are other drafts that the „new“ run would post as well.
    return {
      title: n === 1 ? 'Ein weiterer Entwurf kostet Geld' : `${n} weitere Entwürfe kosten Geld`,
      message: n === 1
        ? 'Diese Anzeige ist kostenlos, aber Kleinanzeigen verlangt für einen weiteren Entwurf eine Gebühr – der Bot kann nicht bezahlen, er würde scheitern.'
        : 'Diese Anzeige ist kostenlos, aber Kleinanzeigen verlangt für weitere Entwürfe eine Gebühr – der Bot kann nicht bezahlen, sie würden scheitern.',
      partialLabel: `${rest} kostenlose veröffentlichen`,
      showRows: true,
    };
  }
  return {
    title: n === 1 ? 'Diese Anzeige kostet Geld' : `${n} Anzeigen kosten Geld`,
    message: n === 1
      ? 'Kleinanzeigen verlangt für diese Anzeige eine Gebühr – der Bot kann nicht bezahlen, sie würde scheitern.'
      : 'Kleinanzeigen verlangt für diese Anzeigen eine Gebühr – der Bot kann nicht bezahlen, sie würden scheitern.',
    partialLabel: `${rest} kostenlose veröffentlichen`,
    showRows: true,
  };
}

export interface FeeDialogRequest {
  plan: FeeDialogPlan;
  resolve(choice: FeeChoice): void;
}

let queue: FeeDialogRequest[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function askFeeDialog(plan: FeeDialogPlan): Promise<FeeChoice> {
  return new Promise((resolve) => {
    queue = [...queue, { plan, resolve }];
    emit();
  });
}

/** The dialog on screen (first of the queue), null when none. The same object until the queue changes. */
export function currentFeeDialog(): FeeDialogRequest | null {
  return queue[0] ?? null;
}

export function subscribeFeeDialog(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The user's choice for the dialog on screen. */
export function answerFeeDialog(choice: FeeChoice): void {
  const [first, ...rest] = queue;
  if (!first) return;
  queue = rest;
  first.resolve(choice);
  emit();
}
