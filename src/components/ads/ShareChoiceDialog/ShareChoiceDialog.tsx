'use client';

import { Button, Modal, ModalText, UiIcon } from '@/components/ui';

interface ShareChoiceDialogProps {
  /** Photos in the share (0 for a text-only share). */
  count: number;
  onAi: () => void;
  onManual: () => void;
}

/** What to do with photos or text shared to the app: let the AI write the ad, or fill the form by hand. */
export function ShareChoiceDialog({ count, onAi, onManual }: ShareChoiceDialogProps) {
  return (
    <Modal
      open
      onClose={onManual}
      title={count > 0 ? `Geteilte Fotos (${count})` : 'Geteilter Text'}
      description={count > 0 ? 'Die Fotos wurden mit Kleinanzeigen Bot UI geteilt.' : 'Der Text wurde mit Kleinanzeigen Bot UI geteilt.'}
      icon={
        <UiIcon name="share" size={null} />
      }
      footer={
        <>
          <Button variant="secondary" size="sm" className="touchTarget" onClick={onManual}>Selbst ausfüllen</Button>
          <Button variant="primary" size="sm" className="touchTarget" onClick={onAi}>Mit KI erstellen</Button>
        </>
      }
    >
      <ModalText>Soll die KI daraus eine Anzeige vorschlagen oder möchtest du sie selbst ausfüllen?</ModalText>
    </Modal>
  );
}
