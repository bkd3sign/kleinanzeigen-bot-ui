'use client';

import { useState, useCallback } from 'react';
import { Button, Input, LinkButton, Notice, UiIcon, useToast } from '@/components/ui';
import styles from './MfaBanner.module.scss';

interface MfaCodeInputProps {
  title: string;
  description: string;
  onSubmit: (code: string) => Promise<void>;
  onPrepare: () => Promise<void>;
  submitPending: boolean;
  preparePending: boolean;
  /** Inside a Modal: only the controls (the dialog header carries icon, title and description). */
  inModal?: boolean;
}

/**
 * Shared MFA code input — same UI for bot MFA, messaging MFA modal, and /messages inline.
 * Shows: code input + submit button + "Neuen Code anfordern" link.
 */
export function MfaCodeInput({ title, description, onSubmit, onPrepare, submitPending, preparePending, inModal = false }: MfaCodeInputProps) {
  const [code, setCode] = useState('');
  const { toast } = useToast();

  const handleSubmit = useCallback(() => {
    if (!code.match(/^\d{4,8}$/)) {
      toast('error', 'Bitte gültigen Code eingeben (4–8 Ziffern)');
      return;
    }
    onSubmit(code.trim());
  }, [code, onSubmit, toast]);

  const handlePrepare = useCallback(() => {
    onPrepare();
  }, [onPrepare]);

  if (inModal) {
    return (
      <>
        <div className={styles.modalForm}>
          <Input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={8}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
            disabled={submitPending || preparePending}
            autoFocus
          />
          <Button
            variant="primary"
            size="sm"
            onClick={handleSubmit}
            loading={submitPending}
            disabled={submitPending || preparePending || code.length < 4}
          >
            {submitPending ? 'Wird geprüft…' : 'Code bestätigen'}
          </Button>
        </div>
        <div className={styles.modalHelp}>
          Code abgelaufen?{' '}
          <Button variant="ghost" size="sm" onClick={handlePrepare} disabled={preparePending}>
            {preparePending ? 'Wird neu gestartet…' : 'Neuen Code anfordern'}
          </Button>
        </div>
      </>
    );
  }

  return (
    <Notice
      tone="warning"
      icon={<UiIcon name="lock" size={null} strokeWidth={1.75} />}
      title={title}
      extra={(
        <div className={styles.controls}>
          <div className={styles.form}>
            <input
              className={styles.input}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={8}
              placeholder="000000"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
              disabled={submitPending || preparePending}
              autoFocus
            />
            <Button
              variant="primary"
              size="sm"
              onClick={handleSubmit}
              disabled={submitPending || preparePending || code.length < 4}
            >
              {submitPending ? 'Wird geprüft…' : 'Code bestätigen'}
            </Button>
          </div>
          <div className={styles.desc}>
            Code abgelaufen?{' '}
            <LinkButton onClick={handlePrepare} disabled={preparePending}>
              {preparePending ? 'Wird neu gestartet…' : 'Neuen Code anfordern'}
            </LinkButton>
          </div>
        </div>
      )}
    >
      {description}
    </Notice>
  );
}
