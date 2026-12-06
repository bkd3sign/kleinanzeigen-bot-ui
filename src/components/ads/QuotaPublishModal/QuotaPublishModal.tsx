'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { Button, Modal, ModalText, ModalStack, UiIcon } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { answerQuotaDialog, currentQuotaDialog, subscribeQuotaDialog } from '@/lib/ads/quota-dialog';
import type { QuotaChoice } from '@/lib/ads/quota-publish';
import { dialogKind, quotaPercent, quotaStage, type QuotaDialogPlan, type QuotaStage } from '@/lib/ads/quota-view';
import { formatStand } from '@/lib/stats/sync-labels';
import styles from './QuotaPublishModal.module.scss';

const STAGE_FILL: Record<QuotaStage, string> = {
  ok: styles.fillOk,
  hint: styles.fillHint,
  warn: styles.fillWarn,
  full: styles.fillFull,
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Ads of other categories do not count against the limit and stay in a partial run: the button and the text say so. */
function partialInfo(plan: QuotaDialogPlan): { others: number; partialLabel: string } {
  const others = plan.partialFiles ? plan.partialFiles.length - plan.free : 0;
  return { others, partialLabel: others > 0 ? `${plan.free} veröffentlichen (+${others})` : `${plan.free} veröffentlichen` };
}

interface Copy {
  title: string;
  message: React.ReactNode;
}

function copyOf(plan: QuotaDialogPlan): Copy {
  const { used, limit, requested, free, price, label } = plan;
  const fee = price ? `je ${price}` : 'eine Gebühr';
  const over = requested - free;
  switch (dialogKind(plan)) {
    case 'full':
      return {
        title: 'Limit erreicht',
        message: (
          <>
            Jede neue Anzeige in {label} kostet gerade <b>{price ?? 'eine Gebühr'}</b>. Der Bot bezahlt nicht, deshalb wird nicht veröffentlicht.
            Plätze werden frei, sobald ältere Anzeigen aus den letzten 30 Tagen fallen.
            {plan.startsAll !== null && (
              <> „Trotzdem versuchen“ startet {plan.startsAll === 1 ? 'die eine neue Anzeige' : `alle ${plan.startsAll} neuen Anzeigen`} deines Workspaces.</>
            )}
          </>
        ),
      };
    case 'crossing':
      return {
        title: `Nur noch ${free} kostenlose ${plural(free, 'Anzeige', 'Anzeigen')}`,
        message: (
          <>
            Es sollen <b>{requested} neue Anzeigen</b> veröffentlicht werden. {free} {plural(free, 'ist', 'sind')} noch kostenlos, für {over} würde Kleinanzeigen {fee} verlangen.
            Der Bot bezahlt nicht:{' '}
            {plan.partialFiles
              ? <>„{partialInfo(plan).partialLabel}“ startet die ersten {free} {partialInfo(plan).others > 0 ? `${plan.label}-Anzeigen und alle anderen` : 'Anzeigen'}, bei „Trotzdem alle“ scheitern die übrigen {over} bei Kleinanzeigen und bleiben unveröffentlicht.</>
              : <>bei „Trotzdem versuchen“ scheitern die übrigen {over} bei Kleinanzeigen und bleiben unveröffentlicht.</>}
          </>
        ),
      };
    default: {
      const after = free - requested;
      return {
        title: `Kontingent zu ${quotaPercent(used, limit)} % genutzt`,
        message: after > 0
          ? <>Nach {requested === 1 ? 'dieser Anzeige' : `diesen ${requested} Anzeigen`} {plural(after, 'ist', 'sind')} noch <b>{after} kostenlos</b>. Ab der {limit + 1}. neuen Anzeige in 30 Tagen verlangt Kleinanzeigen {price ? <>{price} pro Anzeige</> : 'eine Gebühr'}.</>
          : <>Danach ist <b>keine neue Anzeige</b> mehr kostenlos. Ab der {limit + 1}. neuen Anzeige in 30 Tagen verlangt Kleinanzeigen {price ? <>{price} pro Anzeige</> : 'eine Gebühr'}.</>,
      };
    }
  }
}

function Meter({ plan }: { plan: QuotaDialogPlan }) {
  const { used, limit, requested, free, label } = plan;
  const kind = dialogKind(plan);
  const usedFill = STAGE_FILL[quotaStage(used, limit)];
  // Widths in the same unit (ads); the bar always spans the limit or, when more is asked than free, the whole run.
  const segments = kind === 'full'
    ? [{ flex: Math.max(used, 1), cls: STAGE_FILL.full, legend: 'alle kostenlosen Anzeigen genutzt' }]
    : kind === 'crossing'
      ? [
        { flex: used, cls: usedFill, legend: `genutzt ${used}` },
        { flex: free, cls: styles.fillThis, legend: `kostenlos ${free}` },
        { flex: requested - free, cls: styles.fillFull, legend: `würde kosten ${requested - free}` },
      ]
      : [
        { flex: used, cls: usedFill, legend: `genutzt ${used}` },
        { flex: requested, cls: styles.fillThis, legend: `${requested === 1 ? 'diese Anzeige' : 'diese Anzeigen'} ${requested}` },
        { flex: free - requested, cls: styles.fillFree, legend: `danach frei ${free - requested}` },
      ];
  return (
    <div className={styles.meter}>
      <div className={styles.meterHead}>
        <span>{label} · neue Anzeigen in 30 Tagen</span>
        <b>{used} von {limit}</b>
      </div>
      <div className={styles.split} role="img" aria-label={segments.map((s) => s.legend).join(', ')}>
        {segments.filter((s) => s.flex > 0).map((s) => <span key={s.legend} className={s.cls} style={{ '--seg-flex': s.flex } as React.CSSProperties} />)}
      </div>
      <div className={styles.legend}>
        {segments.filter((s) => s.flex > 0).map((s) => (
          <span key={s.legend}><i className={`${styles.dot} ${s.cls}`} />{s.legend}</span>
        ))}
      </div>
    </div>
  );
}

export function QuotaPublishModal({ plan, onChoose }: { plan: QuotaDialogPlan; onChoose: (choice: QuotaChoice) => void }) {
  const now = useNow();
  const { title, message } = copyOf(plan);
  const kind = dialogKind(plan);
  const { partialLabel } = partialInfo(plan);
  // Stable: a new function every render (the age text ticks) would re-run the modal's focus handling.
  const cancel = useCallback(() => onChoose('cancel'), [onChoose]);
  const stand = plan.fetchedAt ? `Laut Kleinanzeigen, ${formatStand(plan.fetchedAt, now).replace('Stand: ', 'Stand ')}.` : 'Laut Kleinanzeigen.';

  let footer: React.ReactNode;
  if (kind === 'full') {
    footer = (
      <>
        <Button variant="outline" size="sm" onClick={() => onChoose('all')}>Trotzdem versuchen</Button>
        <Button variant={plan.offerDraft ? 'outline' : 'primary'} size="sm" onClick={() => onChoose('cancel')}>Abbrechen</Button>
        {plan.offerDraft && <Button variant="primary" size="sm" onClick={() => onChoose('draft')}>Als Entwurf speichern</Button>}
      </>
    );
  } else if (kind === 'crossing') {
    footer = (
      <>
        <Button variant="outline" size="sm" onClick={() => onChoose('cancel')}>Abbrechen</Button>
        {plan.partialFiles ? (
          <>
            <Button variant="outline" size="sm" onClick={() => onChoose('all')}>Trotzdem alle</Button>
            <Button variant="primary" size="sm" onClick={() => onChoose('partial')}>{partialLabel}</Button>
          </>
        ) : (
          <Button variant="primary" size="sm" onClick={() => onChoose('all')}>Trotzdem versuchen</Button>
        )}
      </>
    );
  } else {
    footer = (
      <>
        <Button variant="outline" size="sm" onClick={() => onChoose('cancel')}>Abbrechen</Button>
        <Button variant="primary" size="sm" onClick={() => onChoose('publish')}>Veröffentlichen</Button>
      </>
    );
  }

  return (
    <Modal
      open
      onClose={cancel}
      title={title}
      description="Kontingent kostenloser Anzeigen bei Kleinanzeigen."
      icon={
        <UiIcon name="barChart" size={null} />
      }
      footer={footer}
    >
      <ModalStack>
        <Meter plan={plan} />
        <ModalText>{message}</ModalText>
        <ModalText muted>{stand} Das Limit kann sich ändern.</ModalText>
      </ModalStack>
    </Modal>
  );
}

/** Mounted once in the app shell: shows the dialog a publish entry point asked for. */
export function QuotaPublishHost() {
  const request = useSyncExternalStore(subscribeQuotaDialog, currentQuotaDialog, () => null);
  if (!request) return null;
  return <QuotaPublishModal key={request.plan.used + ':' + request.plan.requested + ':' + request.plan.free} plan={request.plan} onChoose={answerQuotaDialog} />;
}
