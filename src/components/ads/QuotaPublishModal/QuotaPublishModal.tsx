'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { Button, Modal, ModalMeter, ModalText, ModalStack, UiIcon, type ModalMeterSegment, type ModalMeterTone } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { answerQuotaDialog, currentQuotaDialog, subscribeQuotaDialog } from '@/lib/ads/quota-dialog';
import type { QuotaChoice } from '@/lib/ads/quota-publish';
import { dialogKind, quotaPercent, quotaStage, type QuotaDialogPlan, type QuotaStage } from '@/lib/ads/quota-view';
import { formatStand } from '@/lib/stats/sync-labels';

// The stage of the used part follows the dashboard card.
const STAGE_TONE: Record<QuotaStage, ModalMeterTone> = {
  ok: 'green',
  hint: 'yellow',
  warn: 'orange',
  full: 'red',
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const QUEUE_REST_TEXT = 'Freie Plätze starten jetzt, der Rest wartet, bis Kleinanzeigen wieder Platz meldet.';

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
  // Without the publish protection nothing is queued: „Trotzdem versuchen“ posts the ads anyway and the rest fails at Kleinanzeigen.
  const queues = plan.queueRest !== false;
  switch (dialogKind(plan)) {
    case 'full':
      return {
        title: 'Limit erreicht',
        message: (
          <>
            Jede neue Anzeige in {label} kostet gerade <b>{price ?? 'eine Gebühr'}</b>. Der Bot bezahlt nicht, deshalb wird nicht veröffentlicht.
            Plätze werden frei, sobald ältere Anzeigen aus den letzten 30 Tagen fallen.
            {queues
              ? plan.startsAll !== null
                ? <> „Rest einreihen“ nimmt {plan.startsAll === 1 ? 'die eine neue Anzeige' : `alle ${plan.startsAll} neuen Anzeigen`} deines Workspaces auf. {QUEUE_REST_TEXT}</>
                : <> „Rest einreihen“: {QUEUE_REST_TEXT}</>
              : plan.startsAll !== null && (
                <> „Trotzdem versuchen“ startet {plan.startsAll === 1 ? 'die eine neue Anzeige' : `alle ${plan.startsAll} neuen Anzeigen`} deines Workspaces.</>
              )}
          </>
        ),
      };
    case 'crossing':
      return {
        title: `Nur noch ${free} kostenlose ${plural(free, 'Anzeige', 'Anzeigen')}`,
        message: queues ? (
          <>
            Es sollen <b>{requested} neue Anzeigen</b> veröffentlicht werden. {free} {plural(free, 'ist', 'sind')} noch kostenlos, für {over} würde Kleinanzeigen {fee} verlangen.{' '}
            {plan.partialFiles
              ? <>Der Bot bezahlt nicht: „{partialInfo(plan).partialLabel}“ startet die ersten {free} {partialInfo(plan).others > 0 ? `${plan.label}-Anzeigen und alle anderen` : 'Anzeigen'}. „Rest einreihen“: {QUEUE_REST_TEXT}</>
              : <>Der Bot bezahlt nicht. „Rest einreihen“: {QUEUE_REST_TEXT}</>}
          </>
        ) : (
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

/** Used / this publish / free after (or what would cost), in ads; the bar spans the limit or, when more is asked than free, the whole run. */
function meterSegments(plan: QuotaDialogPlan): ModalMeterSegment[] {
  const { used, limit, requested, free } = plan;
  const usedTone = STAGE_TONE[quotaStage(used, limit)];
  switch (dialogKind(plan)) {
    case 'full':
      return [{ value: Math.max(used, 1), tone: 'red', legend: 'alle kostenlosen Anzeigen genutzt' }];
    case 'crossing':
      return [
        { value: used, tone: usedTone, legend: `genutzt ${used}` },
        { value: free, tone: 'accent', legend: `kostenlos ${free}` },
        { value: requested - free, tone: 'red', legend: `würde kosten ${requested - free}` },
      ];
    default:
      return [
        { value: used, tone: usedTone, legend: `genutzt ${used}` },
        { value: requested, tone: 'accent', legend: `${requested === 1 ? 'diese Anzeige' : 'diese Anzeigen'} ${requested}` },
        { value: free - requested, tone: 'free', legend: `danach frei ${free - requested}` },
      ];
  }
}

export function QuotaPublishModal({ plan, onChoose }: { plan: QuotaDialogPlan; onChoose: (choice: QuotaChoice) => void }) {
  const now = useNow();
  const { title, message } = copyOf(plan);
  const kind = dialogKind(plan);
  const { partialLabel } = partialInfo(plan);
  // Stable: a new function every render (the age text ticks) would re-run the modal's focus handling.
  const cancel = useCallback(() => onChoose('cancel'), [onChoose]);
  const source = plan.parts ? `Laut Kleinanzeigen (${plan.parts})` : 'Laut Kleinanzeigen';
  const stand = plan.fetchedAt ? `${source}, ${formatStand(plan.fetchedAt, now).replace('Stand: ', 'Stand ')}.` : `${source}.`;

  // Cancel first, the step that goes on last; when the form offers a draft save, that save is the primary last button.
  let footer: React.ReactNode;
  if (kind === 'full') {
    footer = (
      <>
        <Button variant="outline" size="sm" onClick={cancel}>Abbrechen</Button>
        <Button variant={plan.offerDraft ? 'outline' : 'primary'} size="sm" onClick={() => onChoose('all')}>{plan.queueRest === false ? 'Trotzdem versuchen' : 'Rest einreihen'}</Button>
        {plan.offerDraft && <Button variant="primary" size="sm" onClick={() => onChoose('draft')}>Als Entwurf speichern</Button>}
      </>
    );
  } else if (kind === 'crossing') {
    footer = (
      <>
        <Button variant="outline" size="sm" onClick={cancel}>Abbrechen</Button>
        {plan.partialFiles ? (
          <>
            <Button variant="outline" size="sm" onClick={() => onChoose('all')}>{plan.queueRest === false ? 'Trotzdem alle' : 'Rest einreihen'}</Button>
            <Button variant="primary" size="sm" onClick={() => onChoose('partial')}>{partialLabel}</Button>
          </>
        ) : (
          <Button variant="primary" size="sm" onClick={() => onChoose('all')}>{plan.queueRest === false ? 'Trotzdem versuchen' : 'Rest einreihen'}</Button>
        )}
      </>
    );
  } else {
    footer = (
      <>
        <Button variant="outline" size="sm" onClick={cancel}>Abbrechen</Button>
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
        <ModalMeter title={`${plan.label} · neue Anzeigen in 30 Tagen`} value={`${plan.used} von ${plan.limit}`} segments={meterSegments(plan)} />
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
