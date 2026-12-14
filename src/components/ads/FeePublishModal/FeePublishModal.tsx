'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { Button, Modal, ModalList, ModalListItem, ModalText, ModalStack, UiIcon } from '@/components/ui';
import {
  answerFeeDialog, currentFeeDialog, feeCopyOf, subscribeFeeDialog,
  type FeeChoice, type FeeDialogPlan,
} from '@/lib/ads/fee-dialog';

/**
 * Ads that cost money on Kleinanzeigen (publish, extend): the bot cannot pay, so the user decides before the run starts.
 * Buttons in the quota dialog's order, cancel first: with a partial run like its crossing dialog (cancel, all anyway, the partial
 * run), without one like its full dialog (cancel, try anyway, the draft save when offered).
 */
export function FeePublishModal({ plan, onChoose }: { plan: FeeDialogPlan; onChoose: (choice: FeeChoice) => void }) {
  const { title, message, partialLabel, showRows } = feeCopyOf(plan);
  // Stable: a new function every render would re-run the modal's focus handling.
  const cancel = useCallback(() => onChoose('cancel'), [onChoose]);

  const footer = plan.partialFiles ? (
    <>
      <Button variant="outline" size="sm" onClick={cancel}>Abbrechen</Button>
      <Button variant="outline" size="sm" onClick={() => onChoose('all')}>Trotzdem alle</Button>
      <Button variant="primary" size="sm" onClick={() => onChoose('partial')}>{partialLabel}</Button>
    </>
  ) : (
    <>
      <Button variant="outline" size="sm" onClick={cancel}>Abbrechen</Button>
      <Button variant={plan.offerDraft ? 'outline' : 'primary'} size="sm" onClick={() => onChoose('all')}>Trotzdem versuchen</Button>
      {plan.offerDraft && <Button variant="primary" size="sm" onClick={() => onChoose('draft')}>Als Entwurf speichern</Button>}
    </>
  );

  return (
    <Modal
      open
      onClose={cancel}
      title={title}
      description="Kleinanzeigen verlangt eine Gebühr; der Bot bezahlt nicht."
      icon={
        <UiIcon name="coinDollar" size={null} />
      }
      footer={footer}
    >
      <ModalStack>
        <ModalText>{message}</ModalText>
        {showRows && (
          <ModalList>
            {plan.rows.map((row) => (
              <ModalListItem key={row.file} title={row.title} text={row.text} value={row.price} />
            ))}
          </ModalList>
        )}
      </ModalStack>
    </Modal>
  );
}

/** Mounted once in the app shell: shows the dialog a publish or extend entry point asked for. */
export function FeePublishHost() {
  const request = useSyncExternalStore(subscribeFeeDialog, currentFeeDialog, () => null);
  if (!request) return null;
  return <FeePublishModal plan={request.plan} onChoose={answerFeeDialog} />;
}
